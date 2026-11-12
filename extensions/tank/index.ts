/**
 * Tank: `/tank` shows every live Pi session on one board, and sessions in Tank's home are Tank, the meta agent. Each
 * session's record and messages between sessions come from live-sessions. See README.md, and VISION.md / TODO.md for
 * where this goes.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { liveDir } from "../live-sessions/records.js";
import { registerTank } from "./agent.js";
import { Board, TOGGLE_KEY } from "./board.js";
import { registerReporter } from "./reporter.js";

export default function tank(pi: ExtensionAPI): void {
    const reporter = registerReporter(pi);
    registerTank(pi);

    const openBoard = async (ctx: ExtensionContext) => {
        if (ctx.mode !== "tui") {
            ctx.ui.notify("The tank board needs interactive mode", "error");
            return;
        }
        reporter.setBoardOpen(true);
        try {
            await ctx.ui.custom<void>(
                (tui, theme, _keybindings, done) => new Board(tui, theme, liveDir(), () => done()),
                {
                    overlay: true,
                    overlayOptions: { width: "100%", maxHeight: "100%" },
                },
            );
        } finally {
            reporter.setBoardOpen(false);
        }
    };

    pi.registerCommand("tank", {
        description: "Board of every live Pi session: status, recap, peek, jump to its terminal",
        handler: (_args, ctx) => openBoard(ctx),
    });

    // Opens the board even while you are typing; the board closes on the same key.
    pi.registerShortcut(TOGGLE_KEY, {
        description: "Show or hide the tank board (Hyper+T)",
        handler: (ctx) => openBoard(ctx),
    });
}
