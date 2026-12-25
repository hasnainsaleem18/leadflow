/** Board screen logic, kept apart from Next.js so it can be tested with a fake API. */
import {
  ApiError,
  LEAD_STAGES,
  isUuid,
  type Board,
  type Business,
  type Lead,
  type LeadStage,
} from "@/lib/api";
import { describeFailure } from "@/lib/businesses/service";

/** How many cards each column shows; the column heading always shows the true total. */
export const BOARD_PER_STAGE = 20;

export interface BoardApi {
  business(businessId: string): Promise<Business>;
  board(businessId: string, perStage: number): Promise<Board>;
  move(businessId: string, leadId: string, stage: LeadStage): Promise<Lead>;
}

export type BoardView =
  | { status: "ok"; business: Business; board: Board }
  | { status: "error"; message: string };

export type MoveState =
  | { status: "idle" }
  | { status: "done"; stage: LeadStage }
  | { status: "error"; message: string };

function explain(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return "That business was not found, or you no longer belong to it.";
  }
  return describeFailure(error);
}

export async function loadBoard(api: BoardApi, businessId: string): Promise<BoardView> {
  try {
    const [business, board] = await Promise.all([
      api.business(businessId),
      api.board(businessId, BOARD_PER_STAGE),
    ]);
    return { status: "ok", business, board };
  } catch (error) {
    return { status: "error", message: explain(error) };
  }
}

export function isStage(value: unknown): value is LeadStage {
  return typeof value === "string" && (LEAD_STAGES as readonly string[]).includes(value);
}

/** Reads the chosen stage from a submitted form and asks the API to move the lead. */
export async function handleMoveLead(
  api: BoardApi,
  businessId: string,
  leadId: string,
  data: FormData,
): Promise<MoveState> {
  const stage = data.get("stage");
  if (!isStage(stage)) return { status: "error", message: "Choose a stage to move this lead to." };
  if (!isUuid(leadId)) return { status: "error", message: "That lead was not found." };
  try {
    const moved = await api.move(businessId, leadId, stage);
    return { status: "done", stage: moved.stage };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return { status: "error", message: "That lead was not found. It may have been removed." };
    }
    return { status: "error", message: describeFailure(error) };
  }
}

/** "1 lead" / "3 leads" for a column heading. */
export function countLabel(total: number): string {
  return total === 1 ? "1 lead" : `${total} leads`;
}

/** The note under a capped column, or null when every lead is showing. */
export function moreNote(shown: number, total: number): string | null {
  return total > shown ? `Showing the ${shown} most recent of ${total}.` : null;
}
