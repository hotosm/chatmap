import { describe, expect, it } from "vitest";

import { CONFIGURE, OWN, READ_MESSAGES, REVIEW, SEE, can, sharedRole } from "../src/permissions.js";
import { messagesOn } from "../src/components/Messages/messages.js";

// As the API answers /map/{id} for each role
const validator = { id: "m1", owner: false, role: "validator", actions: ["create_places", "read_messages", "review", "see"] };
const viewer = { id: "m1", owner: false, role: "viewer", actions: ["see"] };
const outsider = { id: "m1", owner: false, role: null, actions: [] };

describe("can", () => {
    it("is what the API says the role can do", () => {
        expect(can(validator, REVIEW)).toBe(true);
        expect(can(validator, CONFIGURE)).toBe(false);
        expect(can(viewer, SEE)).toBe(true);
        expect(can(viewer, READ_MESSAGES)).toBe(false);
    });

    it("gives nothing to someone without a role, even on a public map", () => {
        expect(can(outsider, SEE)).toBe(false);
    });

    it("lets the owner do everything when the API does not tell the actions", () => {
        expect(can({ owner: true }, OWN)).toBe(true);
        expect(can({ owner: false }, SEE)).toBe(false);
        expect(can(undefined, SEE)).toBe(false);
    });
});

describe("sharedRole", () => {
    it("is the role of a map shared with the person, none for their own", () => {
        expect(sharedRole({ role: "admin" })).toBe("admin");
        expect(sharedRole({ role: "owner" })).toBe(null);
        expect(sharedRole({})).toBe(null);
    });
});

describe("messagesOn", () => {
    it("shows the messages to who can read them, with the keys of the map", () => {
        expect(messagesOn(validator, true)).toBe(true);
        expect(messagesOn(viewer, true)).toBe(false);
        expect(messagesOn(validator, false)).toBe(false);
    });
});
