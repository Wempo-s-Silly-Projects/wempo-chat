// Copyright 2026 ItsWempo
//
// This file is part of Wempo's Forum.
//
// Wempo's Forum is free software: you can redistribute it and/or modify it
// under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful, but
// WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the
// GNU Affero General Public License along with this program.  If not,
// see <https://www.gnu.org/licenses/>.
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 ItsWempo

// v4.0 plan 7 follow-up: the composer concern, its own module -- the composer
// builder (attachment row, file/gif strips), the create/reply submits with
// their idempotency keys, and the composer dialogs (gallery picker, polls).
// Bodies moved verbatim from routes/feed.js; feed.js keeps the routes and the
// card actions. The FORM_HANDLERS/ACTIONS registries merge into app.js's
// dispatch maps exactly as feed.js's do.
import { api } from "../api.js";
import { addSubmit, createPanel, element, setMessage } from "../dom.js";
import { state } from "../state.js";
import { createSelect, createTextarea } from "../forms.js";
import {
  COMPOSER_ACCEPT,
  MAX_COMPOSER_FILES,
  addComposerFiles,
  buildComposerBody,
} from "../attachments.js";
import { prepareImageUpload, prepareImageUploads } from "../upload-prep.js";
import { addGifsToComposer, removeGifFromComposer, renderGifThumbs, spareComposerSlots } from "../gifs.js";
import { arrangeGallery, readRecents, rememberRecents, writeRecents } from "../gallery-picks.js";
import { prefersReducedMotion } from "../focus-utils.js";
import { freezeInPlace } from "../still-gif.js";
import { addCAPTCHASlot, takeCAPTCHAPayload } from "../captcha.js";
import { COMPOSER_MAX_CHARS } from "../composer-limits.js";
import { attachDraftAutosave, clearFormDraft, draftKey } from "../drafts.js";
import { attachMentionPicker } from "../mention-lazy.js";
import { t, tn } from "../i18n.js";
import { attachPasteAndDrop, confirmPendingFiles, dismissPendingFiles } from "../composer-paste.js";
import { funSwitchOn, loadFunExtras } from "../fun-gate.js";
import { createDraftNotice } from "../draft-notice.js";
import { attachPollHelpers, duplicatePollSlots, refreshPollHelpers } from "../poll-preview.js";
import { createCapsGuard } from "../caps-guard.js";
import { createComposerToolbar } from "../composer-toolbar.js";
import { vendorIcon } from "../icons.js";
import { attachRichPaste } from "../rich-paste.js";
import { attachAutogrow } from "../autogrow.js";

let activeGifComposerForm = null;
let activePollComposerForm = null;

// Every composer carries the CAPTCHA (Batch F: self-hosted ALTCHA proof
// of work; the kind argument — "post"/"reply" — is kept for callers). board (v2.4.1): a category composer carries
// its board value on the form's dataset; submitNewPost reads the dataset flag
// so the payload picks the board up in the same wire format the rest of the
// body uses. boardChoices (categories v3.1): the home composer renders a
// category <select> instead — submitNewPost reads its value the same way.
function createComposer(name, label, buttonLabel, postID = null,
  _captchaKind, board = null, boardChoices = null) {
  const panel = createPanel(board === "suggestions"
    ? t("composer.shareSuggestion")
    : name === "post-create" ? t("composer.startConversation") : t("common.reply"));
  const form = document.createElement("form");
  form.dataset.form = name;
  if (postID !== null) form.dataset.postId = String(postID);
  if (board) form.dataset.board = board;
  if (boardChoices) {
    form.append(createSelect(document, {
      id: `${name}-${postID ?? "new"}-board`, name: "board",
      label: t("composer.category"),
      options: boardChoices,
    }));
  }
  // The reply-to-reply mini composer shares the "reply" form name with the
  // detail route's root composer, so the textarea id carries the target id to
  // keep label/for pairs unique in the document.
  form.append(createTextarea(document, {
    id: `${name}-${postID ?? "new"}-body`, name: "body", label,
    rows: 4, maxLength: COMPOSER_MAX_CHARS, required: true, counter: true, submitShortcut: true, formatHelp: true,
  }));
  // Draft autosave (wave 2026-11-21): per composer + thread, local-only.
  const bodyField = form.querySelector('textarea[name="body"]');
  const restoredDraft = attachDraftAutosave(form, bodyField, draftKey(name, postID, board, state.currentUser?.id));
  // Restored-draft notice + Discard draft (wave 31): only after a restore.
  if (restoredDraft) form.append(createDraftNotice(document, { form, textarea: bodyField, savedAt: restoredDraft.savedAt }));
  // Batch H: formatting toolbar (Ctrl/Cmd+B/I/K too, emoji picker inside),
  // rich-HTML paste to Markdown, and a body field that grows with its text.
  // Every insertion goes through field-edit.js, so Ctrl/Cmd+Z undoes it.
  bodyField.insertAdjacentElement("beforebegin", createComposerToolbar(bodyField, document));
  attachRichPaste(bodyField);
  attachAutogrow(bodyField);
  // @mention autocomplete (wave 2026-11-21): suggestions from /api/search.
  attachMentionPicker(bodyField, document);
  // Caps guard (wave 5.5 F1): a shouting note + one-click fix, local only.
  form.append(createCapsGuard(bodyField, document));
  // Paste / drop an image (wave 30): staged as pending until Attach.
  form.append(attachPasteAndDrop(form, bodyField, document,
    (notices) => setMessage(notices.join(" "), true)));
  form.append(createComposerAttachmentRow(name === "post-create"));
  addCAPTCHASlot(form);
  addSubmit(form, buttonLabel);
  panel.append(form);
  return panel;
}

// Image attachments on every composer (plan Task 7): a paperclip-style button
// driving a hidden multi-file input, plus a strip of chosen files rendered by
// renderComposerFileStrip. The chosen File objects never enter the DOM — they
// ride on a plain `composerFiles` property of the form, which readForm's
// FormData knows nothing about; submit handlers fold them into the payload.
// Uploads land in the moderation-pending state, so the note mirrors the
// avatar uploader's review-first wording.
function iconAction(icon, label) {
  const button = element("button", "button button-quiet icon-button");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(vendorIcon(document, icon));
  return button;
}

function createComposerAttachmentRow(withPollButton = false) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = COMPOSER_ACCEPT;
  input.multiple = true;
  input.hidden = true;
  input.setAttribute("aria-hidden", "true");
  input.tabIndex = -1;
  input.dataset.composerInput = "images";
  // v5.95: the row is icons with names + tooltips. Attach images stays:
  // Gallery is the shared, staff-approved library (one file, public), not a
  // private per-post upload of several files, so it cannot replace it.
  const attach = iconAction("paperclip", t("composer.attachImagesLabel"));
  attach.dataset.action = "composer-attach";
  // GIF picker (v2.5): the library dialog — approved community GIFs attach
  // by reference (no re-upload bytes; the marketplace's dedup covers them).
  const gifButton = iconAction("images", t("composer.gallery"));
  gifButton.dataset.action = "open-gif-picker";
  // Polls (C3): the Poll button — root composers only. The dialog stashes a
  // { question, options } draft on the form (composerPoll) and the create
  // submit posts it to /api/posts/:id/poll once the thread exists.
  const pollBits = [];
  if (withPollButton) {
    const pollButton = iconAction("chart-column", t("composer.pollLabel"));
    pollButton.dataset.action = "open-poll-dialog";
    pollBits.push(pollButton);
  }
  const gifStrip = element("div", "composer-files");
  gifStrip.dataset.composerStrip = "gifs";
  gifStrip.hidden = true;
  const description = element("span", "form-note");
  description.textContent = t("composer.imageNote", { max: MAX_COMPOSER_FILES });
  const strip = element("div", "composer-files");
  strip.dataset.composerStrip = "images";
  strip.hidden = true;
  const row = element("div", "composer-attach-row");
  // Batch M: "Attach a sketch" only when its opt-in switch is on. v5.84: fun/
  // loads only then; a hidden seat holds the button's place until it has.
  const sketchSlot = funSwitchOn("sketch") ? element("span", "fun-sketch-slot") : null;
  if (sketchSlot) {
    sketchSlot.hidden = true;
    loadFunExtras().then(({ createSketchButton }) => {
      const sketchButton = createSketchButton(document);
      if (sketchButton) sketchSlot.replaceWith(sketchButton);
      else sketchSlot.remove();
    }, () => sketchSlot.remove());
  }
  row.append(attach, gifButton, ...pollBits, ...(sketchSlot ? [sketchSlot] : []), description, strip, gifStrip, input);
  return row;
}

function renderComposerFileStrip(form) {
  const strip = form.querySelector('[data-composer-strip]');
  if (!strip) return;
  const files = form.composerFiles ?? [];
  strip.replaceChildren();
  strip.hidden = files.length === 0;
  renderComposerGifStrip(form);
  for (const [index, file] of files.entries()) {
    const chip = element("span", "composer-file", file.name);
    const remove = element("button", "button button-quiet composer-file-remove", t("common.remove"));
    remove.type = "button";
    remove.dataset.action = "remove-composer-file";
    remove.dataset.fileIndex = String(index);
    chip.append(remove);
    strip.append(chip);
  }
}

function renderComposerGifStrip(form) {
  const gifStrip = form.querySelector('[data-composer-strip="gifs"]');
  if (!gifStrip) return;
  const gifs = form.composerGifs ?? [];
  gifStrip.replaceChildren(...renderGifThumbs(document, form).children);
  gifStrip.hidden = gifs.length === 0;
}

function handleComposerFileSelection(input) {
  const form = input.closest("form");
  if (!form) return;
  const { files, notices } = addComposerFiles(form.composerFiles ?? [], input.files);
  form.composerFiles = files;
  renderComposerFileStrip(form);
  if (notices.length) setMessage(notices.join(" "), true);
  // Reset so re-picking the same file fires another change event.
  input.value = "";
}

function composerSubmissionSignature({ body, files = [], gifs = [], board = null, targetId = null }) {
  return JSON.stringify({
    body,
    board: board || null,
    targetId,
    files: files.map((file) => [file.name, file.size, file.type, file.lastModified]),
    gifs: gifs.map((gif) => String(gif?.id ?? gif?.gifId ?? gif)),
  });
}

function composerIdempotencyKey(form, signature) {
  // Keep a key only while the draft is unchanged. Ambiguous/network failures
  // retry with the same key; editing the draft starts a distinct submission.
  if (!form.dataset.idempotencyKey || form.dataset.idempotencySignature !== signature) {
    form.dataset.idempotencyKey = crypto.randomUUID();
    form.dataset.idempotencySignature = signature;
  }
  return form.dataset.idempotencyKey;
}

function clearComposerKeyForChangedSubmission(form, error) {
  if (error.status === 410 ||
      (error.status === 409 && /Idempotency-Key was already used for a different submission/i.test(error.message))) {
    delete form.dataset.idempotencyKey;
    delete form.dataset.idempotencySignature;
  }
  throw error;
}

async function submitNewPost(form, text) {
  const body = text("body");
  const files = form.composerFiles ?? [];
  const gifs = form.composerGifs ?? [];
  // Categories (v3.1): a dataset board (category composers lock the choice);
  // otherwise the home composer's board <select> — text("board") is "" when
  // the form carries no select at all, so the wire payload stays unchanged.
  const board = form.dataset.board ?? (text("board") || null);
  const signature = composerSubmissionSignature({ body, files, gifs, board });
  const idempotencyKey = composerIdempotencyKey(form, signature);
  // buildComposerBody picks the wire format: FormData (repeatable "images"
  // parts) when files were chosen, otherwise the exact pre-attachment JSON
  // payload. api() passes FormData straight through without a Content-Type.
  // The Suggestions composer's form dataset carries board=suggestions, riding
  // the body in whichever format wins; the home composer has no dataset flag,
  // keeping its payload exactly as before.
  // Upload safety pipeline: byte-check, strip metadata and shrink photos
  // AFTER the idempotency signature, which is keyed to the files as chosen.
  const preparedFiles = await prepareImageUploads(files);
  const submission = buildComposerBody({
    body,
    altcha: await takeCAPTCHAPayload(form),
    files: preparedFiles,
    gifs,
    board,
  });
  let post;
  try {
    post = await api("/api/posts", { method: "POST", body: submission.body, idempotencyKey });
  } catch (error) {
    clearComposerKeyForChangedSubmission(form, error);
  }
  delete form.dataset.idempotencyKey;
  delete form.dataset.idempotencySignature;
  clearFormDraft(form);
  // Polls (C3): a stashed poll attaches to the fresh thread BEFORE the
  // navigation; a failed attach never loses the (already live) post.
  let pollFailed = false;
  if (form.composerPoll) {
    try {
      await api("/api/posts/" + post.id + "/poll", {
        method: "POST",
        body: form.composerPoll,
      });
    } catch {
      pollFailed = true;
    }
  }
  state.router.navigate("/posts/" + post.id);
  setMessage(pollFailed ? t("composer.postLivePollFailed") : t("composer.postLive"));
}

async function submitReplyForm(form, text) {
  const postId = Number(form.dataset.postId);
  const threadId = form.dataset.threadId ?? postId;
  const body = text("body");
  const files = form.composerFiles ?? [];
  const gifs = form.composerGifs ?? [];
  const signature = composerSubmissionSignature({ body, files, gifs, targetId: postId });
  const idempotencyKey = composerIdempotencyKey(form, signature);
  // Same dual wire format as posts; replies carry the same CAPTCHA.
  const preparedFiles = await prepareImageUploads(files);
  const submission = buildComposerBody({
    body,
    altcha: await takeCAPTCHAPayload(form),
    files: preparedFiles,
    gifs,
  });
  try {
    await api("/api/posts/" + postId + "/replies", {
      method: "POST",
      body: submission.body,
      idempotencyKey,
    });
  } catch (error) {
    clearComposerKeyForChangedSubmission(form, error);
  }
  delete form.dataset.idempotencyKey;
  delete form.dataset.idempotencySignature;
  clearFormDraft(form);
  // Reply-to-reply composers remember the thread root (declared above) so the
  // rerender lands back on the conversation, not on the level-1 reply's page.
  await state.renderRoute({ name: "post", id: Number(threadId) });
  setMessage(t("composer.replyAdded"));
}

function gifPickerDialog() {
  return document.querySelector("#gif-picker");
}
// Wave 21 (F2 recents + F3 sort): the picker paints two grids, the
// account's "Recently used" row (only ids the approved list still carries)
// and the rest of the library in the chosen order. Selection spans both
// grids, so the spare-slot cap and the confirm read every pressed thumb.
const galleryView = { gifs: [], spare: 0 };
const selectedGalleryIds = (dialog) =>
  [...dialog.querySelectorAll('.gif-grid-item[aria-pressed="true"]')].map((node) => node.dataset.gifId);
function galleryThumb(dialog, gif, pressed) {
  const thumb = element("button", "gif-grid-item");
  thumb.type = "button";
  thumb.dataset.gifId = gif.id;
  // Wave 22 a11y: a plain toggle button (aria-pressed) inside a role=group;
  // role=option ignored aria-pressed, so the selection was never spoken.
  thumb.setAttribute("aria-pressed", pressed ? "true" : "false");
  thumb.title = t("composer.useImage");
  const img = element("img");
  img.src = gif.url;
  img.loading = "lazy";
  img.alt = t("composer.libraryImage");
  thumb.append(img);
  if (prefersReducedMotion()) freezeInPlace(document, img);
  thumb.addEventListener("click", () => {
    const isPressed = thumb.getAttribute("aria-pressed") === "true";
    if (!isPressed && selectedGalleryIds(dialog).length >= galleryView.spare) {
      setMessage(t("composer.slotsExceeded", { max: MAX_COMPOSER_FILES }), true);
      return;
    }
    thumb.setAttribute("aria-pressed", isPressed ? "false" : "true");
  });
  return thumb;
}
function paintGallery(dialog, keepSelection) {
  const pressed = new Set(keepSelection ? selectedGalleryIds(dialog) : []);
  const sort = dialog.querySelector("#gif-sort")?.value ?? "newest";
  const recents = readRecents(undefined, state.currentUser?.id);
  const { recent, rest } = arrangeGallery(galleryView.gifs, recents, sort);
  const thumbs = (list) => list.map((gif) => galleryThumb(dialog, gif, pressed.has(gif.id)));
  const recentGrid = dialog.querySelector("#gif-recents");
  const recentTitle = dialog.querySelector("#gif-recents-title");
  recentGrid?.replaceChildren(...thumbs(recent));
  if (recentGrid) recentGrid.hidden = recent.length === 0;
  if (recentTitle) recentTitle.hidden = recent.length === 0;
  dialog.querySelector("#gif-grid")?.replaceChildren(...thumbs(rest));
}
async function openGifPicker(button) {
  const form = button.closest("form");
  if (!form) return;
  const dialog = gifPickerDialog();
  if (!dialog) return;
  activeGifComposerForm = form;
  const data = await api("/api/gifs");
  galleryView.gifs = Array.isArray(data.gifs) ? data.gifs : [];
  galleryView.spare = spareComposerSlots(form);
  const sortSelect = dialog.querySelector("#gif-sort");
  if (sortSelect && !sortSelect.dataset.bound) {
    sortSelect.dataset.bound = "true";
    sortSelect.addEventListener("change", () => paintGallery(dialog, true));
  }
  paintGallery(dialog, false);
  dialog.showModal();
}
function confirmGifPicker() {
  const dialog = gifPickerDialog();
  if (!dialog) return;
  const form = connectedComposer(activeGifComposerForm);
  activeGifComposerForm = null;
  const selected = selectedGalleryIds(dialog);
  dialog.close();
  if (!form || selected.length === 0) return;
  const { added } = addGifsToComposer(form, selected);
  if (added.length < selected.length) {
    setMessage(tn("composer.slotsPartial", added.length), true);
  }
  const accountId = state.currentUser?.id;
  writeRecents(undefined, rememberRecents(readRecents(undefined, accountId), added), accountId);
  renderComposerGifStrip(form);
}
async function uploadCommunityGif(input) {
  const file = input.files?.[0];
  if (!file) return;
  try {
    const prepared = await prepareImageUpload(file);
    const upload = new FormData();
    upload.append("gif", prepared, prepared.name);
    const result = await api("/api/gifs", { method: "POST", body: upload });
    const form = connectedComposer(activeGifComposerForm);
    if (result.reuse && form) {
      const { added } = addGifsToComposer(form, [result.id]);
      renderComposerGifStrip(form);
      if (added.length) {
        gifPickerDialog()?.close();
        activeGifComposerForm = null;
        setMessage(t("composer.gifAttached"));
      } else {
        setMessage(t("composer.gifNoSlots"), true);
      }
    } else {
      setMessage(result.reuse
        ? t("composer.gifAlreadyApproved")
        : t("composer.gifSubmitted"));
    }
  } finally {
    input.value = "";
  }
}

function connectedComposer(form) {
  return form && form.isConnected ? form : null;
}

// Poll dialog (C3): open stashes the calling composer; confirm reads the
// question + up to 4 options (blank slots skipped) and rides the draft on the
// form as composerPoll until the post's create submit lands the poll.
const pollDialog = () => document.querySelector("#poll-dialog");

function openPollDialog(button) {
  const form = button.closest("form");
  const dialog = pollDialog();
  if (!form || !dialog) return;
  activePollComposerForm = form;
  attachPollHelpers(dialog, document);
  dialog.showModal();
}

function confirmPollDialog() {
  const dialog = pollDialog();
  const form = connectedComposer(activePollComposerForm);
  if (!form || !dialog) {
    activePollComposerForm = null;
    if (dialog) dialog.close();
    setMessage(t("composer.pollComposerGone"), true);
    return;
  }
  const question = dialog.querySelector("#poll-question").value.trim();
  const options = [1, 2, 3, 4]
    .map((slot) => dialog.querySelector("#poll-option-" + slot)?.value.trim() ?? "")
    .filter(Boolean);
  if (!question || options.length < 2 || options.length > 4) {
    setMessage(t("composer.pollInvalid"), true);
    return;
  }
  // Wave 36: the server's duplicate rule, said before the post goes out.
  if (duplicatePollSlots(options).size) {
    setMessage(t("composer.pollDuplicate"), true);
    return;
  }
  // v5.38.0 F3: an optional closing time (seconds from now; "" = none).
  const closesValue = dialog.querySelector("#poll-closes")?.value ?? "";
  form.composerPoll = closesValue === ""
    ? { question, options }
    : { question, options, closesIn: Number(closesValue) };
  activePollComposerForm = null;
  dialog.querySelector("form").reset();
  refreshPollHelpers(dialog, document);
  dialog.close();
  setMessage(t("composer.pollAttached"));
}

function attachComposerImages(button) {
  // The paperclip button lives inside the composer's form, so `.closest("form")`
  // always resolves the right composer even with several on one page.
  const form = button.closest("form");
  const input = form?.querySelector('[data-composer-input]');
  if (input) input.click();
}

function removeComposerFile(button) {
  const form = button.closest("form");
  if (!form) return;
  const files = form.composerFiles ?? [];
  const index = Number(button.dataset.fileIndex);
  if (Number.isInteger(index) && index >= 0 && index < files.length) {
    files.splice(index, 1);
  }
  form.composerFiles = files;
  renderComposerFileStrip(form);
}

export const FORM_HANDLERS = {
  "post-create": (form, text) => submitNewPost(form, text),
  reply: (form, text) => submitReplyForm(form, text),
};

// The registration seam: FORM_HANDLERS merges into submitForm's dispatch map;
// ACTIONS merges into handleButtonAction's dispatch map (only the composer
// family's entries; the card actions stay in routes/feed.js).
export const ACTIONS = {
  "composer-attach": (button) => attachComposerImages(button),
  "open-gif-picker": (button) => openGifPicker(button),
  "confirm-gif-picker": (button) => confirmGifPicker(button),
  "cancel-gif-picker": () => { activeGifComposerForm = null; gifPickerDialog()?.close(); },
  "choose-gif-upload": () => document.querySelector("#gif-marketplace-file")?.click(),
  "remove-composer-file": (button) => removeComposerFile(button),
  "attach-pending-files": (button) => {
    const form = button.closest("form");
    if (!form) return;
    const notices = confirmPendingFiles(form);
    renderComposerFileStrip(form);
    if (notices.length) setMessage(notices.join(" "), true);
  },
  "dismiss-pending-files": (button) => dismissPendingFiles(button.closest("form")),
  "remove-gif": (button) => {
    const form = button.closest("form");
    if (!form) return;
    removeGifFromComposer(form, button.dataset.gifId);
    renderComposerGifStrip(form);
  },
  "open-poll-dialog": (button) => openPollDialog(button),
  "confirm-poll-dialog": () => confirmPollDialog(),
  "cancel-poll-dialog": () => { activePollComposerForm = null; pollDialog()?.close(); },
};

export {
  createComposer,
  handleComposerFileSelection,
  uploadCommunityGif,
};
