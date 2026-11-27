import React, { useSyncExternalStore } from "react";
import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remotes/client";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar-right/client";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type {} from "@deepseek-ai/dsh-client-ui-slots";

import { PACKAGE_NAME } from "../shared/remote-contract.ts";
import { TYPERT_REMOTE } from "../shared/remote.ts";
import type { PreviewSignal } from "../shared/types.ts";
import { OilSlideIcon } from "./icons.tsx";
import { OilSlideTab } from "./OilSlideTab.tsx";
import { releasePluginCss, remountPluginCss } from "./pluginCss.ts";
import { createOilSlideClientFace, type OilSlideClientFace } from "./rpc.ts";
import "./styles.css";

const TAB_ID = PACKAGE_NAME;
const TAB_KIND = "oil-slide";

interface RemoteReadyStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => number;
  bump: () => void;
}

interface PreviewSignalStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => PreviewSignal | null;
  publish: (signal: PreviewSignal) => void;
}

function createPreviewSignalStore(): PreviewSignalStore {
  let latest: PreviewSignal | null = null;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => latest,
    publish: (signal) => {
      latest = signal;
      for (const listener of listeners) listener();
    },
  };
}

function createRemoteReadyStore(): RemoteReadyStore {
  let tick = 0;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => tick,
    bump: () => {
      tick += 1;
      for (const listener of listeners) listener();
    },
  };
}

interface SidebarTabBodyProps {
  sessionId?: string;
  useSessions?: <T>(selector: (state: { byId: Record<string, { cwd?: string }> }) => T) => T;
  useTabInfo?: () => {
    tab: {
      actions: {
        bindCommands: (commands: { refresh?: () => void }) => () => void;
        openResource: (address: string) => void;
      };
    };
  };
  face: OilSlideClientFace;
  remoteReadyStore: RemoteReadyStore;
  previewSignalStore: PreviewSignalStore;
}

function OilSlideGuideIcon(props: { size?: number; className?: string }) {
  return <OilSlideIcon size={props.size ?? 18} className={props.className} />;
}

function OilSlideTabTitle() {
  return (
    <span className="oil-slide-title-chip">
      <OilSlideIcon size={15} />
      <span>Oil Slide</span>
    </span>
  );
}

function OilSlideTabBody({
  sessionId,
  useSessions,
  useTabInfo,
  face,
  remoteReadyStore,
  previewSignalStore,
}: SidebarTabBodyProps) {
  const remoteReadyTick = useSyncExternalStore(
    remoteReadyStore.subscribe,
    remoteReadyStore.getSnapshot,
  );
  const previewSignal = useSyncExternalStore(
    previewSignalStore.subscribe,
    previewSignalStore.getSnapshot,
  );
  const tabInfo = useTabInfo?.();
  const cwd = useSessions
    ? useSessions((sessions) =>
        sessionId !== undefined ? sessions.byId[sessionId]?.cwd : undefined,
      )
    : undefined;

  return (
    <OilSlideTab
      face={face}
      remoteReadyTick={remoteReadyTick}
      previewSignal={previewSignal}
      sessionId={sessionId}
      workspaceRoot={cwd}
      onBindRefresh={
        tabInfo
          ? (fn) => tabInfo.tab.actions.bindCommands({ refresh: fn })
          : undefined
      }
      onOpenResource={
        tabInfo ? (address) => tabInfo.tab.actions.openResource(address) : undefined
      }
    />
  );
}

export const inject = [
  "slots",
  "sidebarRight",
  "sidebarRightTabs",
  "remote",
];

export function apply(ctx: ClientContext): void {
  const remoteReadyStore = createRemoteReadyStore();
  const previewSignalStore = createPreviewSignalStore();
  const face = createOilSlideClientFace(ctx);

  ctx.effect(() => {
    remountPluginCss();
    return () => {
      releasePluginCss();
    };
  }, `${PACKAGE_NAME}: css`);

  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: TAB_KIND,
        priority: "extension",
        keepMounted: true,
        title: () => "Oil Slide",
        guide: [
          {
            id: "oil-slide",
            order: 25,
            title: () => "Oil Slide",
            description: () => "16:9 演示文稿画布预览、设计稿画廊与原生 PPTX 导出",
            icon: OilSlideGuideIcon,
          },
        ],
      }),
    `${PACKAGE_NAME}: tab-type`,
  );

  const slots = ctx.get("slots") as {
    inject: (slotName: string, setup: () => () => void) => () => void;
    register: (spec: Record<string, unknown>, component: unknown) => () => void;
  };

  ctx.effect(
    () =>
      slots.inject("sidebar.right.pane.tab", () =>
        slots.register(
          {
            name: "sidebar.right.pane.tab",
            key: TAB_ID,
            inject: () => ({ face, remoteReadyStore, previewSignalStore }),
          },
          OilSlideTabBody,
        ),
      ),
    `${PACKAGE_NAME}: tab-body`,
  );

  ctx.effect(
    () =>
      slots.inject("sidebar.right.pane.tab.title", () =>
        slots.register(
          {
            name: "sidebar.right.pane.tab.title",
            key: TAB_ID,
          },
          OilSlideTabTitle,
        ),
      ),
    `${PACKAGE_NAME}: tab-title`,
  );

  ctx.effect(async () => {
    const disposeRemote = await ctx.remote.$mount(TYPERT_REMOTE);
    if (ctx.fiber.state >= 5) {
      await disposeRemote();
      return () => {};
    }
    remoteReadyStore.bump();

    // Long-poll Host preview notifications so oil_slide_open_preview & compile_pptx
    // automatically expand the right sidebar and focus/refresh the Oil Slide tab.
    // Start at -1 so the initial call syncs to the host's current previewSeq without
    // replaying stale signals from earlier sessions.
    let stopped = false;
    let pollController: AbortController | null = null;
    let lastSeq = -1;

    const runPreviewWatcher = async () => {
      while (!stopped && ctx.fiber.state < 5) {
        pollController = new AbortController();
        try {
          const res = await face.waitForPreviewSignal(lastSeq, {
            timeoutMs: 20_000,
            signal: pollController.signal,
          });
          if (stopped) break;
          if (lastSeq < 0 || res.seq > lastSeq) {
            lastSeq = res.seq;
          }
          if (res.changed && res.signal !== null) {
            previewSignalStore.publish(res.signal);
            try {
              ctx.sidebarRight.openTab(TAB_KIND);
            } catch {
              // Ignore when no session is mounted on screen yet.
            }
          }
        } catch {
          if (stopped) break;
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    };
    void runPreviewWatcher();

    return async () => {
      stopped = true;
      pollController?.abort();
      await disposeRemote();
    };
  }, `${PACKAGE_NAME}: remote`);
}
