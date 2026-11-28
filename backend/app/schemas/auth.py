from uuid import UUID
from pydantic import BaseModel, Field


class UserAuthRequest(BaseModel):
    email: str
    password: str = Field(..., min_length=6)  # Kam se kam 6 characters mandatory


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserResponse(BaseModel):
    id: UUID
    email: str

    model_config = {"from_attributes": True}  # SQLAlchemy object ko JSON mein convert karne ke liye