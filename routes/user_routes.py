import os
from fastapi import APIRouter, Depends, HTTPException
from tortoise.exceptions import IntegrityError

from database.models import User, Role, Roles
from database.pydantic_models import SignupModel, LoginModel
from utils.helper import (
    hash_password, verify_password, create_access_token,
    get_current_user, require_admin_access,
)

JWT_EXPIRE_DAYS = int(os.getenv("JWT_EXPIRE_DAYS", "7"))
user_router = APIRouter(prefix="/auth", tags=["auth"])

# Hash of a throwaway password, used to keep login timing similar
# when the email doesn't exist.
_DUMMY_HASH = hash_password("dummy-password-for-timing")


@user_router.get("/roles", dependencies=[Depends(require_admin_access)])
async def get_all_roles():
    return await Role.all()


@user_router.post("/signup", status_code=201)
async def signup(request: SignupModel):
    email = request.email.strip().lower()

    if await User.filter(email=email).exists():
        raise HTTPException(status_code=409, detail="Email already exists")

    role = await Role.get_or_none(role_name=Roles.USER)
    if role is None:
        raise HTTPException(status_code=500, detail="Default role is not configured")

    try:
        user = await User.create(
            email=email,
            password=hash_password(request.password),
            name=request.name.strip(),
            role=role,
        )
    except IntegrityError:
        raise HTTPException(status_code=409, detail="Email already exists")

    return {"id": user.id, "email": user.email, "name": user.name, "role": role.role_name}


@user_router.post("/login")
async def login(request: LoginModel):
    email = request.email.strip().lower()
    user = await User.get_or_none(email=email).select_related("role")

    stored_hash = user.password if user else _DUMMY_HASH
    password_ok = verify_password(request.password, stored_hash)

    if user is None or not password_ok:
        raise HTTPException(status_code=401, detail="Incorrect email or password")

    return {
        "id": user.id,
        "access_token": create_access_token(user.id, user.role.role_name),
        "token_type": "bearer",
        "expires_in": JWT_EXPIRE_DAYS * 86400,
    }


@user_router.get("/me")
async def me(user: User = Depends(get_current_user)):
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "role": user.role.role_name,
    }
