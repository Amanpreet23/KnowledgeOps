from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query
from tortoise.transactions import in_transaction
from tortoise.expressions import Q
from tortoise.exceptions import IntegrityError
from database import models
from database.models import User, Role, Roles
from database.pydantic_models import UserPage, UserSummary, UserProfile, RoleUpdate
from utils.helper import (
    get_current_user, require_admin_access,
)
from typing import Literal
import logging

logger = logging.getLogger(__name__)

admin_routes = APIRouter(prefix="/admin/users", tags=["Admin: User Routes"],
                         dependencies=[Depends(require_admin_access)])

UserSort = Literal["created_at", "-created_at", "email", "-email", "name", "-name"]


def _summary(u) -> UserSummary:
    # The password column is never copied into a response.
    return UserSummary(
        id=u.id, email=u.email, name=u.name,
        role=u.role.role_name, created_at=u.created_at,
    )


async def _profile(user) -> UserProfile:
    """user.role must already be loaded."""
    conv_ids = await models.Conversation.filter(user_id=user.id).values_list("id", flat=True)
    message_count = 0
    last_active = None
    if conv_ids:
        message_count = await models.Message.filter(conversation_id__in=conv_ids).count()
        latest = await (
            models.Conversation.filter(user_id=user.id)
            .order_by("-updated_at").limit(1).values_list("updated_at", flat=True)
        )
        last_active = latest[0] if latest else None

    return UserProfile(
        **_summary(user).model_dump(),
        conversation_count=len(conv_ids),
        message_count=message_count,
        last_active_at=last_active,
    )



@admin_routes.get("", response_model=UserPage)
async def list_users(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    q: str | None = Query(None, max_length=100, description="Search in email or name"),
    role: Roles | None = Query(None),
    sort: UserSort = "-created_at",
):
    qs = models.User.all().select_related("role")
    if q and q.strip():
        term = q.strip()
        qs = qs.filter(Q(email__icontains=term) | Q(name__icontains=term))
    if role:
        qs = qs.filter(role__role_name=role)

    total = await qs.count()
    rows = await qs.order_by(sort, "id").offset((page - 1) * page_size).limit(page_size)
    return UserPage(
        items=[_summary(u) for u in rows],
        total=total, page=page, page_size=page_size,
    )


@admin_routes.get("/{user_id}", response_model=UserProfile)
async def get_user_profile(user_id: UUID):
    user = await models.User.get_or_none(id=user_id).select_related("role")
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")

    conv_ids = await models.Conversation.filter(user_id=user.id).values_list("id", flat=True)
    message_count = 0
    last_active = None
    if conv_ids:
        message_count = await models.Message.filter(conversation_id__in=conv_ids).count()
        latest = await (
            models.Conversation.filter(user_id=user.id)
            .order_by("-updated_at").limit(1).values_list("updated_at", flat=True)
        )
        last_active = latest[0] if latest else None

    return UserProfile(
        **_summary(user).model_dump(),
        conversation_count=len(conv_ids),
        message_count=message_count,
        last_active_at=last_active,
    )


@admin_routes.patch("/{user_id}/role", response_model=UserProfile)
async def change_user_role(
    user_id: UUID,
    body: RoleUpdate,
    admin: models.User = Depends(require_admin_access),
):
    if user_id == admin.id:
        raise HTTPException(409, "You can't change your own role. Ask another admin.")

    async with in_transaction():
        admin_role = await models.Role.get_or_none(role_name=Roles.ADMIN)
        new_role = await models.Role.get_or_none(role_name=body.role)
        if admin_role is None or new_role is None:
            raise HTTPException(500, "Roles are not set up in the database")

        # Lock every admin row. Two admins demoting each other at the same moment
        # then take turns, and the second one sees the real, updated list.
        admins = await models.User.filter(role_id=admin_role.id).select_for_update()

        target = await models.User.get_or_none(id=user_id)
        if target is None:
            raise HTTPException(status_code=404, detail="User not found")

        old_role_id = target.role_id
        if old_role_id != new_role.id:
            if old_role_id == admin_role.id and len(admins) <= 1:
                raise HTTPException(409, "This is the last admin. Promote someone else first.")
            target.role = new_role
            await target.save()
            logger.info("Admin %s changed role of user %s to %s", admin.id, target.id, body.role.value)

        await target.fetch_related("role")

    return await _profile(target)


@admin_routes.delete("/{user_id}")   # use your own router name here
async def delete_user(user_id: UUID, admin: models.User = Depends(require_admin_access)):
    async with in_transaction():
        user = await models.User.get_or_none(id=user_id).select_related("role")
        if user is None:
            raise HTTPException(404, "User not found")
        if user.role.role_name == Roles.ADMIN:
            raise HTTPException(403, "Admins can't be deleted. Change the role to user first, then delete.")
        await user.delete()   # conversations, messages and tokens go with it (cascade)
    logger.info("Admin %s deleted user %s", admin.id, user_id)
    return {"message": "User deleted successfully"}