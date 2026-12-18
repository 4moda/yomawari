import type { Page } from "@playwright/test";

export async function useSyntheticLogFolder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("Chatlogs", { create: true }),
    });
  });
}

/** Append synthetic UTF-16LE lines to a real file handle in the browser's private storage. */
export function appendIntelLog(
  page: Page,
  channel: string,
  lines: readonly { readonly text: string; readonly time: string; readonly speaker?: string }[],
  characterId = 91000001,
  listener?: string,
): Promise<void> {
  return page.evaluate(
    async ({ channel, lines, characterId, listener }) => {
      const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
      const folder = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle("Chatlogs", { create: true });
      const file = await folder.getFileHandle(
        `${channel}_${day}_000000_${String(characterId)}.txt`,
        {
          create: true,
        },
      );
      const { size } = await file.getFile();
      const channelId = channel === "Local" ? "Channel ID: local\r\n" : "";
      const listenerHeader = listener === undefined ? "" : `  Listener:       ${listener}\r\n`;
      const header =
        size === 0
          ? `\uFEFF\r\n${channelId}  Channel Name:    ${channel}\r\n${listenerHeader}\r\n`
          : "";
      const text =
        header +
        lines
          .map(({ text, time, speaker = "Synthetic Scout" }) => {
            const stamp = `${time.slice(0, 10).replaceAll("-", ".")} ${time.slice(11, 19)}`;
            return `\uFEFF[ ${stamp} ] ${speaker} > ${text}\r\n`;
          })
          .join("");
      const bytes = Uint16Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
      const writable = await file.createWritable({ keepExistingData: true });
      await writable.write({ type: "write", position: size, data: bytes });
      await writable.close();
    },
    { channel, lines, characterId, listener },
  );
}
