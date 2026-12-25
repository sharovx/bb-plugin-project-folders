// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { defaultPrefs, type ItemStyles } from "./preferences";
import { installTestMatchMedia } from "./test-match-media";
import { buildChatTree } from "./chat-tree";
import {
  indexChatTree,
  mergeChatOrder,
  planChatDrop,
  type ChatTarget,
} from "./src/modules/sidebar-dnd/models/tree-order";
import { isDetached } from "./src/modules/tree-data";

let app: Awaited<ReturnType<typeof loadPluginApp>>;
beforeAll(async () => {
  installTestMatchMedia();
  app = await loadPluginApp(() => import("./app"));
});
const originalHit = document.elementFromPoint;
afterEach(() => {
  document.elementFromPoint = originalHit;
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

function chat(id: string, patch: Partial<PluginSidebarThread> = {}) {
  const now = Date.now();
  return {
    id,
    title: id,
    projectId: "a",
    isArchived: false,
    isPinned: false,
    isUnread: false,
    parentThreadId: null,
    indicator: "none",
    providerId: "codex",
    activity: {
      workflows: 0,
      backgroundAgents: 0,
      backgroundCommands: 0,
      planMode: 0,
      goals: 0,
    },
    host: { id: "h", name: "Local" },
    environment: { id: "e" },
    createdAt: now,
    updatedAt: now,
    latestAttentionAt: now,
    lastReadAt: now,
    ...patch,
  } as PluginSidebarThread;
}

async function mount(items: ItemStyles = { "p:a": { color: "red" } }) {
  const root = {
    hostId: "h",
    parentId: null,
    id: "a",
    projectId: "a",
    path: "C:\\work",
    name: "Alpha",
  };
  const b = { ...root, id: "b", projectId: "b", path: "D:\\b", name: "Beta" };
  const section = {
    ...root,
    id: "s",
    name: "Section",
    path: "C:\\work\\s",
    sort: 0,
  };
  const group = {
    ...root,
    id: "g",
    name: "Group",
    path: "@group/g",
    kind: "group",
    sort: 1,
  };
  const folders = [
    section,
    group,
    {
      ...section,
      id: "other",
      path: "C:\\work\\other",
      name: "Other",
      sort: 2,
    },
    {
      ...group,
      id: "child",
      parentId: "g",
      path: "@group/child",
      name: "Child",
    },
  ];
  const data = {
    roots: [
      root,
      b,
      { ...b, hostId: "h2" },
      { ...root, id: "c", projectId: "c", name: "Gamma" },
    ],
    folders,
    bindings: {},
    places: { inside: "s" },
    errors: [],
    machines: [{ id: "h", name: "Local", connected: true }],
    projectGroups: [
      { id: "work", name: "Work", sort: 0 },
      { id: "home", name: "Home", sort: 1 },
    ],
    projectGroupMembers: { a: "work", b: "work", c: "home" },
  };
  const ok = () => ({ ok: true });
  const rpc = {
    list: () => data,
    prefs_get: () => ({
      prefs: {
        ...defaultPrefs,
        chatList: {
          ...defaultPrefs.chatList,
          sort: "title",
          autoCollapseInactive: false,
        },
      },
      items,
      stored: true,
    }),
    item_style_save: vi.fn(({ key, style }) => {
      items = { ...items, [key]: style };
      return ok();
    }),
    thread_place: vi.fn(ok),
    thread_move: vi.fn(ok),
    reorder: vi.fn(ok),
    project_group_assign: vi.fn(ok),
    project_group_reorder: vi.fn(ok),
    section_reparent: vi.fn(ok),
  };
  const view = renderSlot(
    app.threadLists[0]!,
    { activeThreadId: null, onNavigate() {} },
    {
      sidebarThreads: {
        projects: [],
        threads: [
          chat("first"),
          chat("second"),
          chat("third"),
          chat("inside"),
          chat("pin", { isPinned: true }),
          chat("different", { projectId: "b" }),
        ],
      },
      rpc,
    },
  );
  await view.findByText("first");
  const row = (name: string) =>
    view.getByText(name).closest<HTMLElement>(".pf-heading, .pf-thread")!;
  const order = () =>
    Array.from(
      view.baseElement.querySelectorAll<HTMLElement>("[data-pf-thread-id]"),
      (el) => el.dataset.pfThreadId,
    ).filter((id) => id !== "inside" && id !== "different");
  return { view, rpc, row, order };
}

function drag(
  source: HTMLElement,
  target: HTMLElement,
  y = 16,
  cancel = false,
) {
  document.elementFromPoint = () => target;
  vi.spyOn(target, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 200, 32),
  );
  const pointer = { pointerId: 7, button: 0, clientX: 45, clientY: y };
  fireEvent.pointerDown(source.querySelector(".pf-label, a")!, {
    ...pointer,
    clientY: 100,
  });
  fireEvent.pointerMove(window, pointer);
  const marker = target.dataset.pfPosition;
  if (cancel) fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.pointerUp(window, pointer);
  expect(document.querySelector("[data-pf-position]")).toBeNull();
  return marker;
}

it("reorders chats in place without touching their working directory and preserves the style", async () => {
  const { row, rpc, order } = await mount();
  expect(order()).toEqual(["pin", "first", "second", "third"]);
  expect(drag(row("third"), row("first"), 4)).toBe("before");
  await waitFor(() =>
    expect(rpc.item_style_save).toHaveBeenCalledWith({
      key: "p:a",
      style: { color: "red", chatOrder: ["third", "first", "second"] },
    }),
  );
  await waitFor(() =>
    expect(order()).toEqual(["pin", "third", "first", "second"]),
  );
  expect(rpc.thread_move).not.toHaveBeenCalled();
  expect(rpc.thread_place).not.toHaveBeenCalled();
});

it("restores manual order and moves a selection as a block", async () => {
  const { row, rpc, order } = await mount({
    "p:a": { chatOrder: ["second", "third", "first"] },
  });
  expect(order()).toEqual(["pin", "second", "third", "first"]);
  for (const id of ["second", "third"]) {
    fireEvent.click(row(id).querySelector("a")!, {
      shiftKey: true,
      ctrlKey: true,
    });
  }
  expect(drag(row("third"), row("first"), 28)).toBe("after");
  await waitFor(() =>
    expect(rpc.item_style_save).toHaveBeenCalledWith({
      key: "p:a",
      style: { chatOrder: ["first", "second", "third"] },
    }),
  );
});

it("inserts a chat beside a chat in another section by filing only", async () => {
  const { row, rpc } = await mount();
  expect(drag(row("second"), row("inside"), 4)).toBe("before");
  await waitFor(() =>
    expect(rpc.item_style_save).toHaveBeenCalledWith({
      key: "f:s",
      style: { chatOrder: ["second", "inside"] },
    }),
  );
  expect(rpc.thread_place).toHaveBeenCalledWith({
    threadId: "second",
    projectId: "a",
    folderId: "s",
  });
  expect(rpc.thread_move).not.toHaveBeenCalled();
});

it("rejects unrelated projects and pin boundaries and cancels reorder on Escape", async () => {
  const { row, rpc } = await mount();
  expect(drag(row("second"), row("different"))).toBeUndefined();
  expect(drag(row("first"), row("pin"))).toBeUndefined();
  expect(drag(row("first"), row("third"), 28, true)).toBe("after");
  expect(drag(row("Group"), row("Child"))).toBeUndefined();
  expect(drag(row("Group"), row("Beta"))).toBeUndefined();
  expect(rpc.section_reparent).not.toHaveBeenCalled();
  expect(rpc.item_style_save).not.toHaveBeenCalled();
  expect(rpc.thread_place).not.toHaveBeenCalled();
  expect(document.body.classList.contains("pf-place-dragging")).toBe(false);
});

it("reorders project groups and suppresses the click after a drag", async () => {
  const { row, rpc } = await mount();
  const button = row("Home").querySelector("button")!;
  expect(drag(row("Home"), row("Work"), 5)).toBe("before");
  fireEvent.click(button);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(rpc.project_group_reorder).toHaveBeenCalledWith({
    ids: ["home", "work"],
  });
});

it("reorders projects without duplicating machine copies", async () => {
  const { row, rpc } = await mount();
  expect(drag(row("Alpha"), row("Beta"), 30)).toBe("after");
  expect(rpc.reorder).toHaveBeenCalledWith({
    kind: "projects",
    ids: ["b", "a", "c"],
  });
  expect(rpc.project_group_assign).not.toHaveBeenCalled();
});

it("places a project in a different group at the indicated position", async () => {
  const { row, rpc } = await mount();
  expect(drag(row("Gamma"), row("Alpha"), 5)).toBe("before");
  expect(rpc.project_group_assign).toHaveBeenCalledWith({
    projectId: "c",
    groupId: "work",
    order: ["c", "a", "b"],
  });
});

it("drops a project directly into a group", async () => {
  const { row, rpc } = await mount();
  expect(drag(row("Beta"), row("Home"))).toBe("inside");
  expect(rpc.project_group_assign).toHaveBeenCalledWith({
    projectId: "b",
    groupId: "home",
  });
});

it("allows ungrouping even when all projects have a group", async () => {
  const { row, rpc, view } = await mount();
  const pointer = { button: 0, clientX: 40, clientY: 19, pointerId: 2 };
  fireEvent.pointerDown(row("Alpha"), pointer);
  fireEvent.pointerMove(window, { ...pointer, clientY: 42 });
  const zone = view.getByText("No group (top level)");
  document.elementFromPoint = () => zone;
  fireEvent.pointerUp(window, pointer);
  expect(rpc.project_group_assign).toHaveBeenCalledWith({
    projectId: "a",
    groupId: null,
  });
});

it("moves sections into folderless groups on a center drop", async () => {
  const { row, rpc } = await mount();
  expect(drag(row("Section"), row("Group"))).toBe("inside");
  expect(rpc.section_reparent).toHaveBeenCalledWith({
    folderId: "s",
    parentId: "g",
  });
  expect(rpc.reorder).not.toHaveBeenCalled();
});

it("reorders sections at the edge, including hidden siblings, without changing global sorting", async () => {
  const { row, rpc } = await mount({ "f:other": { hidden: true } });
  expect(drag(row("Group"), row("Section"), 4)).toBe("before");
  expect(rpc.reorder).toHaveBeenCalledWith({
    kind: "sections",
    ids: ["g", "s", "other"],
    projectId: "a",
    parentId: null,
  });
  await waitFor(() =>
    expect(rpc.item_style_save).toHaveBeenCalledWith({
      key: "p:a",
      style: { manualSections: true },
    }),
  );
});

it("combines reparenting and sibling ordering for an edge drop into another group", async () => {
  const { row, rpc } = await mount();
  expect(drag(row("Section"), row("Child"), 30)).toBe("after");
  expect(rpc.section_reparent).toHaveBeenCalledWith({
    folderId: "s",
    parentId: "g",
    order: ["child", "s"],
  });
});

it("preserves unloaded row slots and never promotes a later page ahead of a saved order", () => {
  const saved = ["2", "1", "3", "4"];
  const next = mergeChatOrder(saved, ["4", "2"]);
  expect(next).toEqual(["4", "1", "3", "2"]);
  const roots = buildChatTree(
    Array.from({ length: 200 }, (_, i) =>
      chat(String(i), { createdAt: 0, updatedAt: 0, latestAttentionAt: 0 }),
    ),
  );
  indexChatTree(roots, undefined, "p:a", next, new Map());
  expect(roots.slice(0, 6).map((node) => node.thread.id)).toEqual([
    "0",
    ...next,
    "5",
  ]);
});

it("reorders children only within their branch and leaves the parent above them", () => {
  const child = chat("child", { parentThreadId: "parent" });
  const other = chat("other", { parentThreadId: "parent" });
  const roots = buildChatTree([chat("parent"), child, other]);
  const targets = new Map<string, ChatTarget>();
  indexChatTree(roots, undefined, "p:a", ["other", "child"], targets);
  expect(roots[0]!.children.map((node) => node.thread.id)).toEqual([
    "other",
    "child",
  ]);
  const at = (key: string) =>
    planChatDrop([child], { key, fraction: 0, thread: true }, targets, {
      roots: [],
      groupByMachine: false,
    });
  expect(at("parent")).toBeNull();
  expect(at("other")?.order).toEqual(["child", "other"]);
});

it("does not mistake a Windows child folder for a detached section", () => {
  const root = {
    id: "p",
    name: "root",
    projectId: "p",
    hostId: "h",
    parentId: null,
    path: "D:\\work",
  };
  expect(
    isDetached([], [root], { ...root, id: "s", path: "D:\\work\\src" }),
  ).toBe(false);
  expect(
    isDetached([], [root], { ...root, id: "s", path: "D:\\work-copy\\src" }),
  ).toBe(true);
});
