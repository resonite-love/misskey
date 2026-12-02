/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as Vue from 'vue';
import ts from 'typescript';
import { compileTemplate, parse } from 'vue/compiler-sfc';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import type { entities } from 'misskey-js';
import { createMfmRenderer } from '@@/js/mfm-renderer.js';
import Simple from '@/components/MkNoteSimple.vue';
import NoteText from '@/components/MkNoteText.vue';
import Article from '@/components/MkNoteArticle.vue';
import DetailedArticle from '@/components/MkNoteDetailedArticle.vue';
import timelineSource from '@/components/MkNote.vue?raw';
import detailSource from '@/components/MkNoteDetailed.vue?raw';
import { applyNoteViewPlugins } from '@/utility/note-view-plugins.js';

const { handler } = vi.hoisted(() => ({ handler: vi.fn<(note: entities.Note) => entities.Note | null>() }));
vi.mock('@/plugin.js', () => ({ getPluginHandlers: () => [{ handler }] }));
vi.mock('@/preferences.js', () => ({ prefer: { s: {} } }));
vi.mock('@/i18n.js', () => ({ i18n: { ts: { deletedNote: 'Deleted', _visibility: {}, _multiNote: {} } } }));
vi.mock('@/components/MkNoteHeader.vue', () => ({ default: { template: '<header/>' } }));
vi.mock('@/components/global/MkAvatar.vue', () => ({ default: { props: ['user'], template: '<div data-avatar :data-cat="user.isCat"/>' } }));
vi.mock('@/components/MkAutoTranslatedNote.vue', () => ({ default: { props: ['note', 'active'], template: '<slot :text="note.text" :translated="false"/>' } }));
vi.mock('@/components/MkMediaList.vue', () => ({ default: { template: '<div/>' } }));
vi.mock('@/components/MkPoll.vue', () => ({ default: { template: '<div/>' } }));
vi.mock('@/components/MkCwButton.vue', () => ({ default: { props: ['modelValue'], emits: ['update:modelValue'], template: '<button @click="$emit(\'update:modelValue\', !modelValue)">Toggle CW</button>' } }));

const dummy = Vue.defineComponent({ template: '<span><slot/></span>' });
const Mfm = createMfmRenderer({ components: () => ({ Url: dummy, Link: dummy, Mention: dummy, A: dummy, Time: dummy, Emoji: dummy, CustomEmoji: dummy }) });
const global = {
 components: { Mfm, MkNoteSimple: Simple, MkNoteText: NoteText, MkNoteArticle: Article, MkNoteDetailedArticle: DetailedArticle },
 mocks: { $style: {}, $appearNote: {} }, directives: { hotkey: {}, 'user-preview': {} },
 stubs: { MkA: dummy, MkAvatar: { props: ['user'], template: '<div data-avatar :data-cat="user.isCat"/>' }, MkNoteSub: true, MkNoteHeader: true, MkNoteDetailedHeader: true, MkNoteInfo: true, MkReactionsViewer: true, MkNotePlacements: true,
  MkAutoTranslatedNote: { props: ['note', 'active'], template: '<slot :text="note.text" :translated="false"/>' },
  ...Object.fromEntries(['MkNoteChannel', 'MkUserName', 'I18n', 'MkTime', 'MkGridspaceReferenceRenote', 'MkInstanceTicker', 'MkNoteCw', 'MkLoading', 'MkMediaList', 'MkPoll', 'MkSpaceCard', 'MkUrlPreview', 'MkGridspaceNoteLinkPreview', 'MkButton', 'MkUserCardMini', 'MkPagination', 'MkReactionIcon'].map(name => [name, true])),
 },
};
const original = { id: 'source', text: 'テスト用 ばなな', cw: null, files: [], emojis: {}, visibility: 'public',
 userId: 'nil', user: { id: 'nil', username: 'nil', host: null, isCat: true }, createdAt: '2026-12-02T00:00:00Z' } as entities.Note;

function mountNative(source: string, note: entities.Note) {
 const viewed = applyNoteViewPlugins(note)!;
 const compiled = compileTemplate({ source: parse(source).descriptor.template!.content, filename: 'repro.vue', id: 'repro', compilerOptions: { mode: 'function', prefixIdentifiers: true } });
 expect(compiled.errors).toEqual([]);
 const renderCode = ts.transpileModule(compiled.code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
 const component = Vue.defineComponent({ render: new Function('Vue', renderCode)(Vue), setup: () => ({
  hardMuted: false, hideByPlugin: false, muted: false, prefer: { s: {} }, keymap: {}, isRenote: false, renoteCollapsed: false,
  isGridspaceReferenceRenote: () => false, note: viewed, appearNote: viewed, inChannel: null, notePage: () => '/notes/' + viewed.id,
  mock: true, showContent: true, canRenote: true, isUnavailableGridspaceNote: () => false, i18n: { ts: { _visibility: {} } },
  pinned: false, onContextmenu: () => {}, showTicker: false, collapsed: false, isDeleted: false, parsed: null, isLong: false, translation: null, translating: false, urls: [], tab: 'replies', isEnabledUrlPreview: false, emitUpdReaction: () => {}, repliesLoaded: false, loadReplies: () => {}, replies: [],
 }) });
 return render(component, { global });
}
beforeEach(() => {
 handler.mockReset();
 handler.mockImplementation(note => { note.user.isCat = false; return note; });
});
afterEach(cleanup);

test.each([['timeline', timelineSource], ['detail', detailSource]])('%s applies view plugins to both standalone notes and quoted sources', (_name, source) => {
 const standalone = mountNative(source, original);
 expect(standalone.container.textContent).toContain('テスト用 ばなな');
 expect(standalone.container.textContent).not.toContain('ばにゃにゃ');
 cleanup(); handler.mockClear();
 const outer = { ...original, id: 'outer', text: 'これを引用する', user: { ...original.user }, renoteId: original.id, renote: original };
 const quoted = mountNative(source, outer);
 expect(quoted.container.textContent).toContain('これを引用する');
 expect(quoted.container.textContent).toContain('テスト用 ばなな');
 expect(quoted.container.textContent).not.toContain('ばにゃにゃ');
 expect(handler.mock.calls.map(([note]) => note.id)).toEqual(['outer', 'source']);
 expect(original.user.isCat).toBe(true);
});

test('a standalone quote runs its view plugin once and leaves the source unchanged', () => {
 const view = render(Simple, { props: { note: original }, global });
 expect(view.container.textContent).toContain('テスト用 ばなな');
 expect(view.container.querySelector('[data-avatar]')?.getAttribute('data-cat')).toBe('false');
 expect(handler).toHaveBeenCalledOnce();
 expect(original.user.isCat).toBe(true);
});

test('a hidden quote stays hidden without showing a deleted-note placeholder', () => {
 handler.mockReturnValue(null);
 const view = render(Simple, { props: { note: original }, global });
 expect(view.container.querySelector('[data-note-simple]')).toBeNull();
 expect(view.queryByText('Deleted')).toBeNull();
 expect(view.container.textContent).not.toContain('テスト用');
});

test('the delegated quote slot does not execute view hooks a second time', () => {
 const view = render(Simple, { props: { note: null }, slots: { default: '<span>Delegated content</span>' }, global });
 expect(view.getByText('Delegated content')).toBeTruthy();
 expect(handler).not.toHaveBeenCalled();
});

test('a missing quote keeps the deleted-note placeholder without running plugins', () => {
 const view = render(Simple, { props: { note: null }, global });
 expect(view.getByText('Deleted')).toBeTruthy();
 expect(handler).not.toHaveBeenCalled();
});

test('CW updates do not repeat non-idempotent view transformations', async () => {
 handler.mockImplementation(note => ({ ...note, text: `Viewed: ${note.text}` }));
 const view = render(Simple, { props: { note: { ...original, cw: 'Warning' } }, global });
 await fireEvent.click(view.getByRole('button', { name: 'Toggle CW' }));
 await fireEvent.click(view.getByRole('button', { name: 'Toggle CW' }));
 expect(handler).toHaveBeenCalledOnce();
 expect(view.container.textContent).toContain('Viewed:');
 expect(view.container.textContent).not.toContain('Viewed: Viewed:');
});

test('replacing a reauthorized quote applies the plugin to the new source only', async () => {
 const view = render(Simple, { props: { note: original }, global });
 await view.rerender({ note: { ...original, text: 'なにかな' } });
 expect(view.container.textContent).toContain('なにかな');
 expect(view.container.textContent).not.toContain('テスト用');
 expect(handler).toHaveBeenCalledTimes(2);
 expect(original.text).toBe('テスト用 ばなな');
});

test.each([false, true])('a reply composer does not transform a displayed note twice (reactive=%s)', reactive => {
 handler.mockImplementation(note => ({ ...note, text: `Viewed: ${note.text}` }));
 const displayed = applyNoteViewPlugins(original)!;
 const view = render(Simple, { props: { note: reactive ? Vue.reactive(displayed) : displayed }, global });
 expect(view.container.textContent).toContain('Viewed:');
 expect(view.container.textContent).not.toContain('Viewed: Viewed:');
 expect(handler).toHaveBeenCalledOnce();
 expect(original.text).toBe('テスト用 ばなな');
});

test('independent views of one API input each apply the plugin once', () => {
 handler.mockImplementation(note => ({ ...note, text: `Viewed: ${note.text}` }));
 const first = applyNoteViewPlugins(original)!;
 const second = applyNoteViewPlugins(original)!;
 expect(handler).toHaveBeenCalledTimes(2);
 expect(first.text).toBe('Viewed: テスト用 ばなな');
 expect(second.text).toBe(first.text);
 expect(first).not.toBe(second);
 const reused = applyNoteViewPlugins(first)!;
 expect(handler).toHaveBeenCalledTimes(2);
 expect(reused).not.toBe(first);
 reused.user.isCat = false;
 expect(first.user.isCat).toBe(true);
});
