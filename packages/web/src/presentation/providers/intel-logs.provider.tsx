import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { IngestApi } from "../../application/ingest-api.port";
import { listChatChannels } from "../../application/list-chat-channels.usecase";
import type { LogFolder, LogFolders } from "../../application/log-folder.port";
import type { PollTimer } from "../../application/poll-timer.port";
import { IntelLogSender, type SendReport } from "../../application/send-intel-logs.usecase";
import { linkedCharacters } from "../hooks/use-auth.hook";
import { useCurrentSettings } from "../hooks/use-current-settings.hook";
import { useAuth } from "./auth-api.provider";
import { useSavedSettings } from "./settings-api.provider";
import { useAnalytics, useCountProblem } from "./analytics.provider";

export interface IntelLogs {
  /** False in a browser that cannot open folders. */
  readonly supported: boolean;
  /** The chosen log folder; null when there is none. */
  readonly folder: LogFolder | null;
  readonly folderReady: boolean;
  /** True when the user has to allow reading the folder again. */
  readonly needsPermission: boolean;
  /** How the sending goes; null while nothing is being sent. */
  readonly report: SendReport | null;
  /** The channels found in the folder; null while it cannot be read. */
  readonly channelNames: () => Promise<readonly string[] | null>;
  /** Both ask the user, so call them from a click. */
  readonly chooseFolder: () => Promise<void>;
  readonly allowReading: () => Promise<void>;
  /** Forgets the folder, here and for the next visit. */
  readonly forgetFolder: () => Promise<void>;
}

const IntelLogsContext = createContext<IntelLogs | null>(null);

const sameReport = (a: SendReport, b: SendReport) =>
  a.sent === b.sent && a.problem === b.problem && a.watching.join("\n") === b.watching.join("\n");

interface IntelLogsProviderProps {
  readonly folders: LogFolders;
  readonly api: IngestApi;
  readonly timer: PollTimer;
  readonly children: ReactNode;
}

/**
 * Sends the new lines of the intel channels while a character is logged in and a folder may be
 * read, whatever page is shown. Sits above the pages so that moving between them changes nothing.
 */
export function IntelLogsProvider({ folders, api, timer, children }: IntelLogsProviderProps) {
  const { owner } = useSavedSettings();
  const characterId = owner?.characterId;
  const linked = linkedCharacters(useAuth().state);
  // Everyone who is logged in: whoever is in the game hears the channels.
  const listeners = useMemo(
    () =>
      characterId === undefined ? [] : [characterId, ...linked.map((added) => added.characterId)],
    [characterId, linked],
  );
  const analytics = useAnalytics();
  const [access, setAccess] = useState<{ folder: LogFolder; granted: boolean } | null>(null);
  const [restored, setRestored] = useState(false);
  const [report, setReport] = useState<{ of: IntelLogSender; value: SendReport } | null>(null);
  const { settings, reload } = useCurrentSettings(access?.granted === true);
  useEffect(() => {
    if (!folders.supported) return;
    let current = true;
    void folders
      .remembered()
      .then(async (folder) => folder && { folder, granted: await folder.mayRead() })
      .then((saved) => {
        // Not over a folder the user chose meanwhile.
        if (current && saved !== null) setAccess((chosen) => chosen ?? saved);
      })
      .catch(() => undefined)
      .finally(() => {
        if (current) setRestored(true);
      });
    return () => {
      current = false;
    };
  }, [folders]);

  // A new sender, which fills in the last minutes again, for each folder and character.
  const activeSender = useRef<IntelLogSender | null>(null);
  const sender = useMemo(
    () =>
      access?.granted && characterId !== undefined
        ? new IntelLogSender(
            access.folder,
            api,
            async () => {
              const saved = await reload();
              return saved?.intelChannels ?? null;
            },
            characterId,
          )
        : null,
    [access, characterId, api, reload],
  );

  useLayoutEffect(() => {
    activeSender.current = sender;
    return () => {
      activeSender.current = null;
    };
  }, [sender]);

  useEffect(() => {
    if (sender === null || settings === null) return;
    let current = true;
    const poll = () => {
      void sender
        .poll(
          settings.intelChannels,
          settings.reportMinutes,
          () => activeSender.current === sender,
          listeners,
        )
        .then((value) => {
          if (!current) return;
          // Taken back in the browser: offer to allow it again.
          if (value.problem === "permission") {
            setAccess((last) => last && { folder: last.folder, granted: false });
            return;
          }
          // The same object while nothing changed, so that nothing is drawn again.
          setReport((last) =>
            last?.of === sender && sameReport(last.value, value) ? last : { of: sender, value },
          );
        })
        .catch(() => undefined);
    };
    poll();
    const stop = timer.start(poll);
    return () => {
      current = false;
      stop();
    };
  }, [sender, settings, timer, listeners]);

  const actions = useMemo(
    () => ({
      channelNames: async () =>
        access?.granted ? listChatChannels(access.folder, new Date()).catch(() => null) : null,
      chooseFolder: async () => {
        const folder = await folders.choose();
        if (folder === null) return;
        setAccess({ folder, granted: true });
        analytics?.count("connect_chat_logs");
      },
      forgetFolder: async () => {
        if (folders.supported) await folders.forget();
        setAccess(null);
      },
      allowReading: async () => {
        if (access !== null && (await access.folder.askToRead())) {
          setAccess((last) =>
            last?.folder === access.folder ? { folder: last.folder, granted: true } : last,
          );
        }
      },
    }),
    [access, analytics, folders],
  );

  useCountProblem("unsupported_browser", !folders.supported && characterId !== undefined);
  useCountProblem("chat_logs_read", report?.value.problem === "read");

  const value: IntelLogs = {
    supported: folders.supported,
    folder: access?.folder ?? null,
    folderReady: !folders.supported || access !== null || restored,
    needsPermission: access !== null && !access.granted,
    report: sender !== null && report?.of === sender ? report.value : null,
    ...actions,
  };

  return <IntelLogsContext value={value}>{children}</IntelLogsContext>;
}

/** The log reading, from the nearest IntelLogsProvider. Throws without one. */
export function useIntelLogs(): IntelLogs {
  const logs = useContext(IntelLogsContext);
  if (logs === null) throw new Error("useIntelLogs needs an IntelLogsProvider above it");
  return logs;
}
