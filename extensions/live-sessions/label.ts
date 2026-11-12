import { basename } from "node:path";

export const LABEL_CHARS = 120;

export function firstLine(text: string): string {
    const line = text.split("\n").find((candidate) => candidate.trim()) ?? "";
    return line.trim().slice(0, LABEL_CHARS);
}

/** A prompt's label: its first line of your own text, skipping files attached with @ (else the first file's name). */
export function promptLabel(text: string): string {
    const files = [...text.matchAll(/<file name="([^"]*)">[\s\S]*?<\/file>/g)];
    const own = firstLine(files.reduce((rest, [block]) => rest.replace(block, ""), text));
    return own || (files[0] ? basename(files[0][1]!) : "");
}
