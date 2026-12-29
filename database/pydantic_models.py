from pydantic import BaseModel, Field, EmailStr, ConfigDict
from uuid import UUID
from .models import IngestStatus, Roles
from datetime import datetime


class SignupModel(BaseModel):
    password: str = Field(min_length=8, max_length=255)
    email: EmailStr
    name: str


class LoginModel(BaseModel):
    email: EmailStr
    password: str


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=1000)
    conversation_id: UUID | None = None


class ConversationUpdateModel(BaseModel):
    title: str


class Document(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    path: str
    name: str
    status: IngestStatus
    chunk_count: int
    error: str | None
    last_ingested_at: datetime | None
    created_at: datetime


class Section(BaseModel):
    chunk_index: int
    section: str


class DocumentDetails(Document):
    sections: list[Section]


class DocumentPage(BaseModel):
    items: list[Document]
    total: int
    page: int
    page_size: int


class DocumentStatusOut(BaseModel):
    id: UUID
    status: IngestStatus
    error: str | None
    chunk_count: int
    last_ingested_at: datetime | None
    stage: dict | None = None


class DocumentUpload(Document):
    estimated_chunks: int


class DocumentContent(BaseModel):
    id: UUID
    path: str
    name: str
    content: str
    size_bytes: int
    truncated: bool


class UserSummary(BaseModel):
    id: UUID
    name: str
    email: str
    created_at: datetime
    role: Roles


class UserProfile(UserSummary):
    conversation_count: int
    message_count: int
    last_active_at: datetime | None


class UserPage(BaseModel):
    items: list[UserSummary]
    total: int
    page: int
    page_size: int


class RoleUpdate(BaseModel):
    role: Roles

