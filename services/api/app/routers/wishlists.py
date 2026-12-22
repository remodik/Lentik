from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import get_current_user
from app.db.deps import get_db
from app.models.membership import Membership
from app.models.shopping import ShoppingItem, ShoppingList
from app.models.user import User
from app.models.wishlist import WishlistItem
from app.schemas.wishlists import (
    ShoppingItemResponse,
    ShoppingListResponse,
    ShoppingPurchaseInput,
    TitleInput,
    WishlistInput,
    WishlistResponse,
)
from app.services.family import require_membership
from app.ws.manager import ws_manager

router = APIRouter(prefix="/families/{family_id}", tags=["wishlists", "shopping"])
Db = Annotated[AsyncSession, Depends(get_db)]


async def family_member(
    family_id: UUID, db: Db, user: Annotated[User, Depends(get_current_user)]
) -> Membership:
    return await require_membership(family_id, user, db)


Member = Annotated[Membership, Depends(family_member)]


def wish_response(item: WishlistItem, viewer_id: UUID) -> WishlistResponse:
    reserver = item.reserved_by_user_id if viewer_id != item.owner_id else None
    return WishlistResponse(
        id=item.id,
        owner_id=item.owner_id,
        title=item.title,
        url=item.url,
        price_estimate=item.price_estimate,
        comment=item.comment,
        priority=item.priority,
        is_received=item.is_received,
        reserved_by_user_id=reserver,
        is_reserved=reserver is not None,
    )


async def get_wish(
    db: Db, member: Member, item_id: UUID, *, lock: bool = False
) -> WishlistItem:
    query = select(WishlistItem).where(
        WishlistItem.id == item_id, WishlistItem.family_id == member.family_id
    )
    item = await db.scalar(query.with_for_update() if lock else query)
    if item is None:
        raise HTTPException(404, "Подарок не найден")
    return item


def check_wish_owner(item: WishlistItem, member: Member) -> None:
    if item.owner_id != member.user_id:
        raise HTTPException(403, "Изменять подарок может только его владелец")


@router.get("/wishlists", response_model=list[WishlistResponse])
async def list_wishes(
    response: Response, db: Db, member: Member, member_id: UUID | None = None
):
    response.headers["Cache-Control"] = "private, no-store"
    query = select(WishlistItem).where(WishlistItem.family_id == member.family_id)
    if member_id is not None:
        query = query.where(WishlistItem.owner_id == member_id)
    items = await db.scalars(
        query.order_by(WishlistItem.is_received, WishlistItem.title, WishlistItem.id)
    )
    return [wish_response(item, member.user_id) for item in items]


@router.get("/wishlists/{item_id}", response_model=WishlistResponse)
async def read_wish(item_id: UUID, response: Response, db: Db, member: Member):
    response.headers["Cache-Control"] = "private, no-store"
    return wish_response(await get_wish(db, member, item_id), member.user_id)


@router.post("/wishlists", response_model=WishlistResponse, status_code=201)
async def create_wish(body: WishlistInput, db: Db, member: Member):
    item = WishlistItem(
        family_id=member.family_id,
        owner_id=member.user_id,
        **body.model_dump(mode="json"),
    )
    db.add(item)
    await db.flush()
    result = wish_response(item, member.user_id)
    await db.commit()
    return result


@router.put("/wishlists/{item_id}", response_model=WishlistResponse)
async def update_wish(item_id: UUID, body: WishlistInput, db: Db, member: Member):
    item = await get_wish(db, member, item_id, lock=True)
    check_wish_owner(item, member)
    for field, value in body.model_dump(mode="json").items():
        setattr(item, field, value)
    result = wish_response(item, member.user_id)
    await db.commit()
    return result


@router.delete("/wishlists/{item_id}", status_code=204)
async def delete_wish(item_id: UUID, db: Db, member: Member):
    item = await get_wish(db, member, item_id, lock=True)
    check_wish_owner(item, member)
    await db.delete(item)
    await db.commit()


@router.post("/wishlists/{item_id}/reserve", response_model=WishlistResponse)
@router.delete("/wishlists/{item_id}/reserve", response_model=WishlistResponse)
async def change_reservation(item_id: UUID, db: Db, member: Member, request: Request):
    item = await get_wish(db, member, item_id, lock=True)
    if item.owner_id == member.user_id:
        raise HTTPException(400, "Нельзя бронировать собственный подарок")
    if item.reserved_by_user_id not in (None, member.user_id):
        raise HTTPException(409, "Подарок уже забронировал другой участник")
    if request.method == "POST":
        if item.is_received:
            raise HTTPException(409, "Подарок уже получен")
        item.reserved_by_user_id = member.user_id
    else:
        item.reserved_by_user_id = None
    result = wish_response(item, member.user_id)
    await db.commit()
    return result


async def get_shopping_list(
    db: Db, member: Member, list_id: UUID, *, lock: bool = False
) -> ShoppingList:
    query = select(ShoppingList).where(
        ShoppingList.id == list_id, ShoppingList.family_id == member.family_id
    )
    shopping_list = await db.scalar(query.with_for_update() if lock else query)
    if shopping_list is None:
        raise HTTPException(404, "Список покупок не найден")
    return shopping_list


async def get_shopping_item(
    db: Db, member: Member, list_id: UUID, item_id: UUID
) -> ShoppingItem:
    item = await db.scalar(
        select(ShoppingItem)
        .where(
            ShoppingItem.id == item_id,
            ShoppingItem.list_id == list_id,
            ShoppingItem.family_id == member.family_id,
        )
        .with_for_update()
    )
    if item is None:
        raise HTTPException(404, "Пункт списка не найден")
    return item


async def save_shopping_change(db: Db, member: Member) -> None:
    family_id = member.family_id
    await db.commit()
    await ws_manager.broadcast_to_family(family_id, {"type": "shopping_lists_changed"})


@router.get("/shopping-lists", response_model=list[ShoppingListResponse])
async def list_shopping_lists(db: Db, member: Member):
    lists = await db.scalars(
        select(ShoppingList)
        .where(ShoppingList.family_id == member.family_id)
        .order_by(ShoppingList.title, ShoppingList.id)
    )
    return lists.all()


@router.post("/shopping-lists", response_model=ShoppingListResponse, status_code=201)
async def create_shopping_list(body: TitleInput, db: Db, member: Member):
    shopping_list = ShoppingList(family_id=member.family_id, title=body.title)
    db.add(shopping_list)
    await db.flush()
    result = ShoppingListResponse.model_validate(shopping_list)
    await save_shopping_change(db, member)
    return result


@router.get("/shopping-lists/{list_id}", response_model=ShoppingListResponse)
async def read_shopping_list(list_id: UUID, db: Db, member: Member):
    return await get_shopping_list(db, member, list_id)


@router.patch("/shopping-lists/{list_id}", response_model=ShoppingListResponse)
async def rename_shopping_list(list_id: UUID, body: TitleInput, db: Db, member: Member):
    shopping_list = await get_shopping_list(db, member, list_id, lock=True)
    shopping_list.title = body.title
    result = ShoppingListResponse.model_validate(shopping_list)
    await save_shopping_change(db, member)
    return result


@router.delete("/shopping-lists/{list_id}", status_code=204)
async def delete_shopping_list(list_id: UUID, db: Db, member: Member):
    await db.delete(await get_shopping_list(db, member, list_id, lock=True))
    await save_shopping_change(db, member)


@router.get(
    "/shopping-lists/{list_id}/items", response_model=list[ShoppingItemResponse]
)
async def list_shopping_items(list_id: UUID, db: Db, member: Member):
    await get_shopping_list(db, member, list_id)
    items = await db.scalars(
        select(ShoppingItem)
        .where(
            ShoppingItem.list_id == list_id, ShoppingItem.family_id == member.family_id
        )
        .order_by(ShoppingItem.is_purchased, ShoppingItem.title, ShoppingItem.id)
    )
    return items.all()


@router.post(
    "/shopping-lists/{list_id}/items",
    response_model=ShoppingItemResponse,
    status_code=201,
)
async def create_shopping_item(list_id: UUID, body: TitleInput, db: Db, member: Member):
    await get_shopping_list(db, member, list_id, lock=True)
    item = ShoppingItem(
        family_id=member.family_id,
        list_id=list_id,
        title=body.title,
        added_by_user_id=member.user_id,
    )
    db.add(item)
    await db.flush()
    result = ShoppingItemResponse.model_validate(item)
    await save_shopping_change(db, member)
    return result


@router.patch(
    "/shopping-lists/{list_id}/items/{item_id}", response_model=ShoppingItemResponse
)
async def rename_shopping_item(
    list_id: UUID, item_id: UUID, body: TitleInput, db: Db, member: Member
):
    item = await get_shopping_item(db, member, list_id, item_id)
    if item.title != body.title:
        item.title = body.title
        item.version += 1
    result = ShoppingItemResponse.model_validate(item)
    await save_shopping_change(db, member)
    return result


@router.put(
    "/shopping-lists/{list_id}/items/{item_id}/purchase",
    response_model=ShoppingItemResponse,
)
async def set_shopping_purchase(
    list_id: UUID, item_id: UUID, body: ShoppingPurchaseInput, db: Db, member: Member
):
    item = await get_shopping_item(db, member, list_id, item_id)
    if item.is_purchased == body.is_purchased:
        return ShoppingItemResponse.model_validate(item)
    item.version += 1
    item.is_purchased = body.is_purchased
    item.purchased_by_user_id = member.user_id if body.is_purchased else None
    result = ShoppingItemResponse.model_validate(item)
    await save_shopping_change(db, member)
    return result


@router.delete("/shopping-lists/{list_id}/items/{item_id}", status_code=204)
async def delete_shopping_item(list_id: UUID, item_id: UUID, db: Db, member: Member):
    await db.delete(await get_shopping_item(db, member, list_id, item_id))
    await save_shopping_change(db, member)
