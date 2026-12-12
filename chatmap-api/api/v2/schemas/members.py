from typing import Literal

from pydantic import BaseModel, Field, model_validator

# How the people of a map are told apart: the email they were added with, or their name
MAX_LABEL_LENGTH = 200


class MemberItem(BaseModel):
    """A person of a map other than its owner: their id in the login of HOT, how to tell them, their role."""
    user_id: str
    label: str
    role: Literal["admin", "validator", "viewer"]


class MembersResponse(BaseModel):
    """
    The owner of a map (their id in the login of HOT) and its other people,
    oldest first; and the id of who asks, so they are told among them.
    """
    owner_id: str
    members: list[MemberItem]
    you: str


class NewMember(BaseModel):
    """
    Someone to add to a map, by the email of their HOT account (found in the
    login of HOT), or someone already in it to give another role, by their id.
    """
    email: str | None = Field(default=None, max_length=MAX_LABEL_LENGTH)
    user_id: str | None = Field(default=None, max_length=100)
    role: Literal["admin", "validator", "viewer"]

    @model_validator(mode="after")
    def check_who(self) -> "NewMember":
        if (self.email is None) == (self.user_id is None):
            raise ValueError("a person is added by email or by user_id")
        if self.email is not None and "@" not in self.email.strip():
            raise ValueError("that is not an email")
        return self
