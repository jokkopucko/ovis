import type { SlashCommand } from "../../shared/protocol.ts";

/**
 * The pane's command for the configured close-tab skill: its exact name, else the one skill whose
 * name after its plugin namespace is that name (`close-tab` finds `jokko:close-tab`). None for a
 * builtin, which runs no check, or when two plugins name it: a guess there could run the wrong one.
 */
export function closeTabCommand(commands: readonly SlashCommand[], wanted: string): SlashCommand | null {
  if (wanted === "") return null;
  const skills = commands.filter((command) => command.source !== "builtin");
  const exact = skills.find((command) => command.name === wanted);
  if (exact !== undefined) return exact;
  if (wanted.includes(":")) return null;
  const namespaced = skills.filter((command) => command.name.includes(":") && command.name.split(":").at(-1) === wanted);
  return namespaced.length === 1 ? namespaced[0]! : null;
}

/** What the composer sends for the command: the skill in the form the pane's agent invokes it. */
export function closeTabMessage(command: SlashCommand): string {
  return `${command.trigger ?? "/"}${command.name}`;
}
