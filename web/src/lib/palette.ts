// Government CBT question-palette states — shared by the exam runner and
// (later) any review UI. Single source of truth for colors and legend.

export type PaletteAnswer = { selected_option: number | null; flagged: boolean };
export type PaletteState = "not_visited" | "not_answered" | "answered" | "marked" | "answered_marked";

export function paletteState(a: PaletteAnswer | undefined, visited: boolean): PaletteState {
  const answered = a?.selected_option !== null && a?.selected_option !== undefined;
  const flagged = !!a?.flagged;
  // Answer/flag states win over "visited" — restored attempts keep the correct
  // palette state even though the visited set resets on refresh.
  if (answered && flagged) return "answered_marked";
  if (answered) return "answered";
  if (flagged) return "marked";
  if (!visited) return "not_visited";
  return "not_answered";
}

export const PALETTE_STYLE: Record<PaletteState, string> = {
  not_visited: "bg-white text-slate-400 border border-slate-300",
  not_answered: "bg-violet-100 text-violet-700",
  answered: "bg-green-600 text-white",
  marked: "bg-purple-500 text-white",
  answered_marked: "bg-green-600 text-white outline outline-2 outline-purple-500",
};

export const PALETTE_LEGEND: { state: PaletteState; label: string }[] = [
  { state: "not_visited", label: "Not Visited" },
  { state: "not_answered", label: "Not Answered" },
  { state: "answered", label: "Answered" },
  { state: "marked", label: "Marked for Review" },
  { state: "answered_marked", label: "Answered & Marked" },
];
