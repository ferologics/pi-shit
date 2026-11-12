import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const packageJsonPath = path.join(root, "package.json");
const extensionsPackageJsonPath = path.join(root, "extensions", "package.json");

function toPosix(value) {
    return value.split(path.sep).join("/");
}

function listDirectoriesWithMarker(baseDir, markerFile) {
    const absoluteBaseDir = path.join(root, baseDir);
    if (!fs.existsSync(absoluteBaseDir)) {
        return [];
    }

    return fs
        .readdirSync(absoluteBaseDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(baseDir, entry.name, markerFile))
        .filter((relativePath) => fs.existsSync(path.join(root, relativePath)))
        .map(toPosix)
        .sort();
}

function listThemeFiles(baseDir) {
    const absoluteBaseDir = path.join(root, baseDir);
    if (!fs.existsSync(absoluteBaseDir)) {
        return [];
    }

    return fs
        .readdirSync(absoluteBaseDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map((entry) => toPosix(path.join(baseDir, entry.name)))
        .sort();
}

const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));

const extensions = listDirectoriesWithMarker("extensions", "index.ts");
// Upstream copies listed in forks.json, loaded by the root package only, not the extensions mirror.
// pi-review is a subtree of earendil-works/pi-review whose triage turn runs pi-shit's review-triage skill;
// prompt-editor is mitsuhiko/agent-stuff's prompt-editor.ts with our patches on top.
const rootOnlyExtensions = ["extensions/pi-review/review.ts", "extensions/prompt-editor/prompt-editor.ts"];
const skills = listDirectoriesWithMarker("skills", "SKILL.md");
const themes = listThemeFiles("themes");

if (extensions.length === 0) {
    throw new Error("No extensions discovered. Expected extensions/*/index.ts files.");
}

if (skills.length === 0) {
    throw new Error("No skills discovered. Expected skills/*/SKILL.md files.");
}

packageJson.pi = packageJson.pi || {};
packageJson.pi.extensions = [...extensions, ...rootOnlyExtensions].sort();
packageJson.pi.skills = skills;
packageJson.pi.themes = themes.length > 0 ? themes : ["themes"];

fs.writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 4)}\n`, "utf8");

if (fs.existsSync(extensionsPackageJsonPath)) {
    const extensionsPackageJson = JSON.parse(fs.readFileSync(extensionsPackageJsonPath, "utf8"));
    const extensionEntries = extensions.map((entry) => entry.replace(/^extensions\//, ""));

    extensionsPackageJson.pi = extensionsPackageJson.pi || {};
    extensionsPackageJson.pi.extensions = extensionEntries;

    fs.writeFileSync(extensionsPackageJsonPath, `${JSON.stringify(extensionsPackageJson, null, 4)}\n`, "utf8");
}

console.log(
    `✓ Regenerated pi manifest (${extensions.length} extensions, ${skills.length} skills, ${themes.length} themes)`,
);
