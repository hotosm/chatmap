import { describe, expect, it } from "vitest";

import { DEFAULT_ROLE, ROLES, ROLE_HELP, addFailure, isEmail, mapLink } from "../src/components/Permissions/members.js";

describe("the people of a map", () => {
    it("are added with the role that can do the least unless another is chosen", () => {
        expect(DEFAULT_ROLE).toBe("viewer");
        expect(ROLES).toEqual(["admin", "validator", "viewer"]);
    });

    it("each role says what it can do", () => {
        for (const role of ROLES) expect(ROLE_HELP[role].defaultMessage).toBeTruthy();
    });

    it("are added by something that looks like an email", () => {
        expect(isEmail(" ana@example.org ")).toBe(true);
        expect(isEmail("ana")).toBe(false);
        expect(isEmail("ana@example")).toBe(false);
        expect(isEmail("")).toBe(false);
    });

    it("tells why someone could not be added", () => {
        expect(addFailure(404)).toBe("noAccount");
        expect(addFailure(503)).toBe("loginDown");
        // The API did not answer at all
        expect(addFailure(0)).toBe("loginDown");
        expect(addFailure(422)).toBe("notEmail");
        expect(addFailure(403)).toBe("notAllowed");
        expect(addFailure(500)).toBe("notSaved");
    });

    it("pass the link of the map page", () => {
        expect(mapLink("https://chatmap.hotosm.org", "m1")).toBe("https://chatmap.hotosm.org/#/map/m1");
    });
});
