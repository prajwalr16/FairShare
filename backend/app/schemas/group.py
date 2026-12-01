from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from .balance import BalanceResponse, DebtRelationship
from .common import APIModel
from .expense import ExpenseActivityResponse, ExpenseSummary
from .family import FamilyBalanceOut, FamilyDebtRelationship, GroupFamilyOut
from .settlement import SettlementResponse

SUPPORTED_GROUP_TYPES = {"Trip", "Home", "Friends", "Office", "Other"}
SUPPORTED_ROLES = {"admin", "member", "viewer"}


class GroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    type: str = "Trip"
    currency: str = Field(default="INR", min_length=3, max_length=3)
    description: str | None = Field(default=None, max_length=500)
    budget: Decimal | None = Field(default=None, ge=0)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Group name is required.")
        return value

    @field_validator("currency")
    @classmethod
    def clean_currency(cls, value: str) -> str:
        value = value.strip().upper()
        if not value.isalpha():
            raise ValueError("Currency must be a valid 3-letter code.")
        return value

    @field_validator("type")
    @classmethod
    def valid_type(cls, value: str) -> str:
        value = value.strip()
        if value not in SUPPORTED_GROUP_TYPES:
            raise ValueError("Invalid group type.")
        return value

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str | None) -> str | None:
        value = value.strip() if value else None
        return value or None

    @field_validator("budget")
    @classmethod
    def validate_budget(cls, value: Decimal | None) -> Decimal | None:
        if value is not None and value != value.quantize(Decimal("0.01")):
            raise ValueError("Budget supports up to 2 decimal places.")
        return value


class GroupUpdate(GroupCreate):
    pass


class GroupBudgetUpdate(BaseModel):
    budget: Decimal | None = Field(default=None, ge=0)

    @field_validator("budget")
    @classmethod
    def validate_budget(cls, value: Decimal | None) -> Decimal | None:
        if value is not None and value != value.quantize(Decimal("0.01")):
            raise ValueError("Budget supports up to 2 decimal places.")
        return value


class TransferOwnership(BaseModel):
    new_owner_id: UUID


class GroupSummary(APIModel):
    id: UUID
    owner_id: UUID
    name: str
    type: str
    currency: str
    description: str | None
    budget: Decimal | None = None
    created_at: datetime
    updated_at: datetime | None = None
    user_net_balance: Decimal | None = None
    user_paid: Decimal | None = None
    user_owed: Decimal | None = None
    total_expenses: Decimal | None = None
    member_count: int | None = None


class GroupSettings(GroupSummary):
    is_owner: bool
    role: str


class MemberResponse(APIModel):
    id: UUID
    group_id: UUID
    user_id: UUID | None
    email: str | None = None
    full_name: str | None
    role: str
    status: str
    is_placeholder: bool = False
    display_name: str | None = None
    created_at: datetime
    updated_at: datetime | None = None


class RoleUpdate(BaseModel):
    role: str

    @field_validator("role")
    @classmethod
    def clean_role(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in SUPPORTED_ROLES:
            raise ValueError("Role must be admin, member, or viewer.")
        return value


class InviteMember(BaseModel):
    email: str
    redirect_to: str | None = None

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str) -> str:
        value = value.strip().lower()
        if "@" not in value or "." not in value.split("@")[-1]:
            raise ValueError("Invalid email address.")
        return value


class AcceptInvitation(BaseModel):
    group_id: UUID
    full_name: str | None = Field(default=None, max_length=120)
    claim_member_id: UUID | None = None

    @field_validator("full_name")
    @classmethod
    def clean_full_name(cls, value: str | None) -> str | None:
        value = value.strip() if value else None
        return value or None


class MemberBatchCreate(BaseModel):
    names: list[str] = Field(min_length=1, max_length=50)

    @field_validator("names")
    @classmethod
    def clean_names(cls, values: list[str]) -> list[str]:
        cleaned: list[str] = []
        for val in values:
            s = val.strip()
            if s and s not in cleaned:
                cleaned.append(s)
        if not cleaned:
            raise ValueError("At least one member name is required.")
        return cleaned


class UnclaimedMemberResponse(APIModel):
    id: UUID
    group_id: UUID
    display_name: str
    email: str | None = None
    created_at: datetime


class PendingInvitation(APIModel):
    group_id: UUID
    group_name: str
    email: str
    member_id: UUID | None = None
    status: str


class GroupOverview(APIModel):
    id: UUID
    owner_id: UUID
    name: str
    type: str
    currency: str
    description: str | None
    budget: Decimal | None = None
    created_at: datetime
    is_owner: bool
    role: str
    current_user_balance: BalanceResponse | None
    top_debts: list[DebtRelationship]
    recent_expenses: list[ExpenseSummary]
    recent_settlements: list[SettlementResponse] = Field(default_factory=list)
    recent_activities: list[ExpenseActivityResponse] = Field(default_factory=list)


class GroupFinancialResponse(APIModel):
    balances: list[BalanceResponse]
    direct: list[DebtRelationship]
    simplified: list[DebtRelationship]
    families: list[GroupFamilyOut] = Field(default_factory=list)
    family_balances: list[FamilyBalanceOut] = Field(default_factory=list)
    family_direct: list[FamilyDebtRelationship] = Field(default_factory=list)
    family_simplified: list[FamilyDebtRelationship] = Field(default_factory=list)
