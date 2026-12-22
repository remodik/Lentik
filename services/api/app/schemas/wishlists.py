from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, StringConstraints


class TitleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ]


class WishlistInput(TitleInput):
    url: HttpUrl | None = None
    price_estimate: Decimal | None = Field(
        default=None, ge=0, max_digits=12, decimal_places=2
    )
    comment: str | None = Field(default=None, max_length=2000)
    priority: Literal["low", "normal", "high"] = "normal"
    is_received: bool = False


class WishlistResponse(WishlistInput):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    owner_id: UUID
    reserved_by_user_id: UUID | None
    is_reserved: bool


class ShoppingListResponse(TitleInput):
    model_config = ConfigDict(from_attributes=True)

    id: UUID


class ShoppingItemResponse(TitleInput):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    added_by_user_id: UUID | None
    purchased_by_user_id: UUID | None
    is_purchased: bool
    version: int


class ShoppingPurchaseInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_purchased: bool
