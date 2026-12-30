import {
  addNote,
  deleteNote,
  editNote,
  getBoard,
  getBusiness,
  getLead,
  getStageHistory,
  listLeads,
  listNotes,
  moveLead,
} from "@/lib/api";
import type { DetailApi } from "@/lib/leads/detail";
import type { BoardApi } from "@/lib/leads/board";
import type { NotesApi } from "@/lib/leads/notes";
import type { LeadsApi } from "@/lib/leads/service";

/** The real API client, bound to one user's access token. */
export function leadsApi(accessToken: string): LeadsApi {
  return {
    business: (businessId) => getBusiness(accessToken, businessId),
    list: (businessId, query) => listLeads(accessToken, businessId, query),
  };
}

export function boardApi(accessToken: string): BoardApi {
  return {
    business: (businessId) => getBusiness(accessToken, businessId),
    board: (businessId, perStage) => getBoard(accessToken, businessId, perStage),
    move: (businessId, leadId, stage) => moveLead(accessToken, businessId, leadId, stage),
  };
}

export function detailApi(accessToken: string): DetailApi {
  return {
    business: (businessId) => getBusiness(accessToken, businessId),
    lead: (businessId, leadId) => getLead(accessToken, businessId, leadId),
    history: (businessId, leadId) => getStageHistory(accessToken, businessId, leadId),
    notes: (businessId, leadId) => listNotes(accessToken, businessId, leadId),
    move: (businessId, leadId, stage) => moveLead(accessToken, businessId, leadId, stage),
  };
}

export function notesApi(accessToken: string): NotesApi {
  return {
    add: (businessId, leadId, body) => addNote(accessToken, businessId, leadId, body),
    edit: (businessId, leadId, noteId, body) => editNote(accessToken, businessId, leadId, noteId, body),
    remove: (businessId, leadId, noteId) => deleteNote(accessToken, businessId, leadId, noteId),
  };
}
