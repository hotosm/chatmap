import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Only the icons copied to public/shoelace/assets/icons are served: one that is not there draws nothing
const ICONS = join(__dirname, "../public/shoelace/assets/icons");
const SRC = join(__dirname, "../src");

const filesIn = (dir) => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesIn(path) : /\.(jsx?|tsx?)$/.test(name) ? [path] : [];
});

// name="x" of an icon, the names in name={a ? "x" : "y"}, and icon: "x" of the lists of icons
const iconsUsed = (code) => {
    const names = new Set();
    for (const line of code.split("\n").filter((text) => /sl-icon|SlIcon/.test(text))) {
        for (const [, name] of line.matchAll(/name=["']([a-z0-9-]+)["']/g)) names.add(name);
        for (const [, expression] of line.matchAll(/name=\{([^}]*)\}/g)) {
            // The names a ternary gives, not what it compares
            for (const [, name] of expression.matchAll(/[?:]\s*["']([a-z0-9-]+)["']/g)) names.add(name);
        }
    }
    for (const [, name] of code.matchAll(/icon:\s*["']([a-z0-9-]+)["']/g)) names.add(name);
    return names;
};

describe("icons", () => {
    it("every icon the app uses is one it serves", () => {
        const served = new Set(readdirSync(ICONS).map((name) => name.replace(/\.svg$/, "")));
        const missing = filesIn(SRC).flatMap((path) =>
            [...iconsUsed(readFileSync(path, "utf8"))].filter((name) => !served.has(name)).map((name) => `${name} (${path.slice(SRC.length + 1)})`),
        );
        expect(missing).toEqual([]);
    });
});
