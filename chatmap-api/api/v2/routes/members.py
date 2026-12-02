from fastapi import APIRouter, HTTPException, Request, Response
from hotosm_auth_fastapi import CurrentUser

from api.v2.errors import call_store
from api.v2.schemas.members import MemberItem, MembersResponse, NewMember
from results.error import StoreUnavailable
from store.hot_login import account_of
from store.map_members_store import MapMembersStore

router = APIRouter()


def _member_item(row) -> MemberItem:
    return MemberItem(user_id=row.user_id, label=row.label, role=row.role)


@router.get("/maps/{map_id}/members")
async def read_members(map_id: str, user: CurrentUser) -> MembersResponse:
    owner_id, rows = await call_store(MapMembersStore.members(map_id, user.id))
    return MembersResponse(owner_id=owner_id, members=[_member_item(row) for row in rows], you=user.id)


@router.put("/maps/{map_id}/members")
async def set_member(map_id: str, member: NewMember, request: Request, user: CurrentUser) -> MemberItem:
    """
    Adds someone to a map by the email of their HOT account (found in the
    login of HOT), or gives another role to someone already in it, by their id.
    """
    if member.email is None:
        return _member_item(await call_store(MapMembersStore.set_role(map_id, user.id, member.user_id, member.role)))
    # The permission first: the login of HOT is asked only for who can add people
    await call_store(MapMembersStore.check_manages(map_id, user.id))
    email = member.email.strip().lower()
    try:
        found = await account_of(email, request.cookies.get("hanko"))
    except StoreUnavailable:
        raise HTTPException(status_code=503, detail="The login of HOT cannot be asked for that email now.")
    if found is None:
        raise HTTPException(status_code=404, detail="No HOT account has that email.")
    member_id, name = found
    row = await call_store(MapMembersStore.add_member(map_id, user.id, member_id, member.role, name or email))
    return _member_item(row)


@router.delete("/maps/{map_id}/members/{member_id}", status_code=204)
async def remove_member(map_id: str, member_id: str, user: CurrentUser) -> Response:
    await call_store(MapMembersStore.remove_member(map_id, user.id, member_id))
    return Response(status_code=204)

