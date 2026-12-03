import { describe, expect, it } from "vitest";

import { ALL, NONE, hiddenRows, placeRows, shownRows } from "../src/components/Places/places.js";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const status = {
    id: "k-status", single: true, closed: true,
    values: [
        { id: "v-open", value: "Open", color: "#2E7D32" },
        { id: "v-closed", value: "Closed", color: "#C62828" },
        { id: "v-delay", value: "Delayed", color: "#F9A825", expires_after: 6 },
    ],
};
const point = (id, props) => ({ type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { id, place: true, removed: false, point_tags: [], ...props } });
const tag = (value_id, since) => ({ key_id: "k-status", value_id, since, confirmed_at: since });
const features = [
    point("p-road", { name: "Road 52", point_tags: [tag("v-closed", "2026-12-02T11:50:00Z")] }),
    point("p-main", { name: "main checkpoint", point_tags: [tag("v-open", "2026-12-02T09:00:00Z")] }),
    point("p-south", { name: "South access" }),
    point("p-north", { name: "North intersection", point_tags: [tag("v-delay", "2026-12-01T20:00:00Z")] }),
    point("p-old", { name: "Old gate", removed: true }),
    point("r-report", { place: false, message: "Calle inundada" }),
    point("r-hidden", { place: false, removed: true, message: "Probando" }),
];

describe("placeRows", () => {
    const rows = placeRows(features, status, NOW);

    it("lists the places on the map by name, not the reports nor the hidden ones", () => {
        expect(rows.map((row) => row.name)).toEqual(["main checkpoint", "North intersection", "Road 52", "South access"]);
    });

    it("gives each place the value it shows on the map, and since when", () => {
        const road = rows.find((row) => row.id === "p-road");
        expect(road.value.value).toBe("Closed");
        expect(road.since).toBe("2026-12-02T11:50:00Z");
    });

    it("says nothing of a place without a value, and unknown of one that expired", () => {
        expect(rows.find((row) => row.id === "p-south").value).toBe(null);
        expect(rows.find((row) => row.id === "p-north").unknown).toBe(true);
    });

    it("lists them without values when the map has no key that colors it", () => {
        expect(placeRows(features, null, NOW).map((row) => row.value)).toEqual([null, null, null, null]);
    });
});

describe("shownRows", () => {
    const rows = placeRows(features, status, NOW);

    it("shows all of them, the ones of a value, or the ones without one", () => {
        expect(shownRows(rows, ALL)).toHaveLength(4);
        expect(shownRows(rows, "v-closed").map((row) => row.id)).toEqual(["p-road"]);
        expect(shownRows(rows, NONE).map((row) => row.id)).toEqual(["p-north", "p-south"]);
    });
});

describe("hiddenRows", () => {
    it("lists the places and reports hidden from the map, with what they say", () => {
        expect(hiddenRows(features).map((row) => [row.id, row.name])).toEqual([["p-old", "Old gate"], ["r-hidden", "Probando"]]);
    });
});
