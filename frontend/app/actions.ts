"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  handleSignIn,
  handleSignOut,
  handleSignUp,
  type FormState,
} from "@/lib/auth/service";
import { safeNextPath } from "@/lib/auth/validation";
import { businessApi } from "@/lib/businesses/api";
import { handleCreateBusiness, type OnboardingState } from "@/lib/businesses/service";
import { formApi } from "@/lib/forms/api";
import { boardApi, leadEditApi, notesApi } from "@/lib/leads/api";
import {
  handleAddNote,
  handleDeleteNote,
  handleEditNote,
  type NoteState,
} from "@/lib/leads/notes";
import { handleMoveLead, type MoveState } from "@/lib/leads/board";
import { handleArchive, handleEditLead, type ArchiveState, type EditState } from "@/lib/leads/edit";
import { handleRotateKey, handleSaveForm, type FormSettingsState } from "@/lib/forms/service";
import { inviteApi } from "@/lib/invites/api";
import {
  handleAcceptInvite,
  handleCreateInvite,
  handleRevokeInvite,
  type AcceptState,
  type InviteState,
  type RevokeState,
} from "@/lib/invites/service";
import { createAuthClient, getSignedInUser } from "@/lib/supabase/server";

const NOT_CONFIGURED: FormState = {
  status: "error",
  message: "Sign-in is not set up on this server yet.",
};

export async function signUpAction(_prev: FormState, data: FormData): Promise<FormState> {
  const client = await createAuthClient();
  if (!client) return NOT_CONFIGURED;
  const state = await handleSignUp(client, data);
  if (state.status === "signed_in") redirect("/dashboard");
  return state;
}

export async function signInAction(_prev: FormState, data: FormData): Promise<FormState> {
  const client = await createAuthClient();
  if (!client) return NOT_CONFIGURED;
  const state = await handleSignIn(client, data);
  if (state.status === "signed_in") redirect(safeNextPath(data.get("next")));
  return state;
}

export async function signOutAction(): Promise<void> {
  const client = await createAuthClient();
  if (client) await handleSignOut(client);
  redirect("/sign-in");
}

export async function createBusinessAction(
  _prev: OnboardingState,
  data: FormData,
): Promise<OnboardingState> {
  // Server actions can be called directly, so check the session here too.
  const user = await getSignedInUser();
  if (!user) redirect("/sign-in?next=%2Fonboarding");
  const state = await handleCreateBusiness(businessApi(user.accessToken), data);
  if (state.status === "done") redirect("/dashboard");
  return state;
}

export async function createInviteAction(
  businessId: string,
  _prev: InviteState,
  data: FormData,
): Promise<InviteState> {
  const user = await getSignedInUser();
  if (!user) redirect("/sign-in?next=%2Fdashboard");
  // The API decides whether this user may invite to this business.
  const state = await handleCreateInvite(inviteApi(user.accessToken), businessId, data);
  if (state.status === "created") revalidatePath(`/team/${businessId}`);
  return state;
}

export async function revokeInviteAction(
  businessId: string,
  inviteId: string,
): Promise<RevokeState> {
  const user = await getSignedInUser();
  if (!user) redirect("/sign-in?next=%2Fdashboard");
  const state = await handleRevokeInvite(inviteApi(user.accessToken), businessId, inviteId);
  if (state.status === "done") revalidatePath(`/team/${businessId}`);
  return state;
}

export async function acceptInviteAction(
  _prev: AcceptState,
  data: FormData,
): Promise<AcceptState> {
  const user = await getSignedInUser();
  if (!user) redirect("/sign-in?next=%2Finvite");
  const state = await handleAcceptInvite(inviteApi(user.accessToken), data);
  if (state.status === "done") redirect("/dashboard");
  return state;
}

export async function saveFormAction(
  businessId: string,
  _prev: FormSettingsState,
  data: FormData,
): Promise<FormSettingsState> {
  const user = await getSignedInUser();
  if (!user) redirect("/sign-in?next=%2Fdashboard");
  // The API decides whether this user may change this form.
  const state = await handleSaveForm(formApi(user.accessToken), businessId, data);
  if (state.status === "saved") revalidatePath(`/forms/${businessId}`);
  return state;
}

export async function rotateKeyAction(
  businessId: string,
  _prev: FormSettingsState,
  data: FormData,
): Promise<FormSettingsState> {
  const user = await getSignedInUser();
  if (!user) redirect("/sign-in?next=%2Fdashboard");
  const state = await handleRotateKey(formApi(user.accessToken), businessId, data);
  if (state.status === "saved") revalidatePath(`/forms/${businessId}`);
  return state;
}

export async function moveLeadAction(
  businessId: string,
  leadId: string,
  _prev: MoveState,
  data: FormData,
): Promise<MoveState> {
  const user = await getSignedInUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/board/${businessId}`)}`);
  // The API decides whether this user may move this lead; it answers 404 for anyone else's.
  const state = await handleMoveLead(boardApi(user.accessToken), businessId, leadId, data);
  if (state.status === "done") {
    revalidatePath(`/board/${businessId}`);
    revalidatePath(`/leads/${businessId}`);
    revalidatePath(`/leads/${businessId}/${leadId}`);
  }
  return state;
}

async function noteUser(businessId: string, leadId: string) {
  // Server actions can be called directly, so check the session here too.
  const user = await getSignedInUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/leads/${businessId}/${leadId}`)}`);
  return user;
}

// For all three note actions the API decides who may do what: anyone outside the business gets a
// 404, and a member who may not change a note gets a 403.
export async function addNoteAction(
  businessId: string,
  leadId: string,
  _prev: NoteState,
  data: FormData,
): Promise<NoteState> {
  const user = await noteUser(businessId, leadId);
  const state = await handleAddNote(notesApi(user.accessToken), businessId, leadId, data);
  if (state.status === "done") revalidatePath(`/leads/${businessId}/${leadId}`);
  return state;
}

export async function editNoteAction(
  businessId: string,
  leadId: string,
  noteId: string,
  _prev: NoteState,
  data: FormData,
): Promise<NoteState> {
  const user = await noteUser(businessId, leadId);
  const state = await handleEditNote(notesApi(user.accessToken), businessId, leadId, noteId, data);
  if (state.status === "done") revalidatePath(`/leads/${businessId}/${leadId}`);
  return state;
}

export async function deleteNoteAction(
  businessId: string,
  leadId: string,
  noteId: string,
  _prev: NoteState,
  _data: FormData,
): Promise<NoteState> {
  const user = await noteUser(businessId, leadId);
  const state = await handleDeleteNote(notesApi(user.accessToken), businessId, leadId, noteId);
  if (state.status === "done") revalidatePath(`/leads/${businessId}/${leadId}`);
  return state;
}

// Both actions re-check the session, and the API decides: a lead of another business is a 404.
function refreshLead(businessId: string, leadId: string): void {
  revalidatePath(`/leads/${businessId}`);
  revalidatePath(`/leads/${businessId}/${leadId}`);
  revalidatePath(`/board/${businessId}`);
}

export async function editLeadAction(
  businessId: string,
  leadId: string,
  _prev: EditState,
  data: FormData,
): Promise<EditState> {
  const user = await noteUser(businessId, leadId);
  const state = await handleEditLead(leadEditApi(user.accessToken), businessId, leadId, data);
  if (state.status === "done") refreshLead(businessId, leadId);
  return state;
}

export async function archiveLeadAction(
  businessId: string,
  leadId: string,
  archived: boolean,
  _prev: ArchiveState,
  _data: FormData,
): Promise<ArchiveState> {
  const user = await noteUser(businessId, leadId);
  const state = await handleArchive(leadEditApi(user.accessToken), businessId, leadId, archived);
  if (state.status === "done") refreshLead(businessId, leadId);
  return state;
}
