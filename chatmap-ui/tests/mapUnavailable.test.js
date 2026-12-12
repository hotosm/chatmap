import { describe, expect, it } from "vitest";

import { unavailable } from "../src/components/MapUnavailable/unavailable.js";

describe("unavailable", () => {
    it("tells why a map cannot be shown from what the API answered", () => {
        expect(unavailable(401)).toBe("login");
        expect(unavailable(403)).toBe("denied");
        expect(unavailable(404)).toBe("missing");
    });

    it("shows the map when it came, and leaves other failures as they were", () => {
        expect(unavailable(200)).toBe(null);
        expect(unavailable(500)).toBe(null);
    });
});
