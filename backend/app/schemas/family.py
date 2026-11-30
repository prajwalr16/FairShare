from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from .common import APIModel


class GroupFamilyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    member_user_ids: list[UUID] = Field(min_length=1, max_length=50)
    head_user_id: UUID | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Family name is required.")
        return value

    @field_validator("member_user_ids")
    @classmethod
    def dedupe_members(cls, values: list[UUID]) -> list[UUID]:
        seen: list[UUID] = []
        for uid in values:
            if uid not in seen:
                seen.append(uid)
        if not seen:
            raise ValueError("Select at least one member for the family.")
        return seen


class GroupFamilyUpdate(GroupFamilyCreate):
    pass


class GroupFamilyMemberOut(APIModel):
    user_id: UUID
    full_name: str | None = None
    email: str | None = None
    is_placeholder: bool = False
    is_head: bool = False


class GroupFamilyOut(APIModel):
    id: UUID
    group_id: UUID
    name: str
    head_user_id: UUID | None = None
    head_name: str | None = None
    members: list[GroupFamilyMemberOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime | None = None


class FamilyMemberBreakdown(APIModel):
    user_id: UUID
    name: str
    total_paid: Decimal
    total_owed: Decimal
    net_balance: Decimal
    contribution_amount: Decimal | None = None


class FamilyBalanceOut(APIModel):
    entity_id: str
    is_family: bool
    family_id: UUID | None = None
    head_user_id: UUID | None = None
    name: str
    total_paid: Decimal
    total_owed: Decimal
    net_balance: Decimal
    members: list[FamilyMemberBreakdown] = Field(default_factory=list)


class FamilyDebtRelationship(APIModel):
    from_entity_id: str
    to_entity_id: str
    from_is_family: bool
    to_is_family: bool
    from_family_id: UUID | None = None
    to_family_id: UUID | None = None
    from_user_id: UUID
    to_user_id: UUID
    from_name: str
    to_name: str
    amount: Decimal
    from_members: list[FamilyMemberBreakdown] = Field(default_factory=list)
    to_members: list[FamilyMemberBreakdown] = Field(default_factory=list)


class FamilySettlementCreate(BaseModel):
    from_family_id: UUID | None = None
    from_user_id: UUID | None = None
    to_family_id: UUID | None = None
    to_user_id: UUID | None = None
    payer_user_id: UUID
    amount: Decimal = Field(gt=0)
    note: str | None = Field(default=None, max_length=500)
