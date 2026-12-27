import * as ContextMenu from "@radix-ui/react-context-menu";
import { Fragment, type KeyboardEvent, type ReactElement, useRef } from "react";
import { useTranslation } from "react-i18next";
import { characterPortraitUrl } from "../../domain/portrait-url.service";
import { dotlanSystemUrl, zkillboardSystemUrl } from "../../domain/system-links.service";
import { MenuItem, MenuItemLink } from "../atoms/menu-item.component";
import { SecurityBadge } from "../atoms/security-badge.component";
import { Text } from "../atoms/text.component";
import type { MenuCharacter, MenuSystem, SystemMenuActions } from "../hooks/use-game-client.hook";
import { useNarrowWindow } from "../hooks/use-narrow-window.hook";
import styles from "./system-menu.module.scss";

interface SystemMenuProps {
  /** What the menu is of; the trigger sets it before the menu opens. */
  system: MenuSystem | null;
  /** Without them there is no menu. */
  actions?: SystemMenuActions | undefined;
  onOpenChange?: (open: boolean) => void;
  /** The one element whose right-click, long press or Menu key opens the menu. */
  children: ReactElement;
}

const WAYPOINTS = [
  ["destination", "menu.destination"],
  ["waypoint", "menu.waypoint"],
] as const;
const INFORMATION = ["information", "menu.information"] as const;

/**
 * Radix picks an item on every Enter or Space keydown, so a key held on "Set destination" would open
 * the submenu and then send by its auto-repeat. A command needs a press of its own.
 */
function ignoreKeyRepeat(event: KeyboardEvent) {
  if (!event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  event.stopPropagation();
}

/**
 * The menu of a solar system (ADR 0019). A destination or waypoint is sent only by picking a
 * character from its submenu, even when there is just one, or all of them at once; the information
 * window, which changes nothing, only when there are several.
 */
export function SystemMenu({ system, actions, onOpenChange, children }: SystemMenuProps) {
  const { t } = useTranslation();
  const narrow = useNarrowWindow();
  const isOpen = useRef(false);
  // On a narrow window neither the menu nor a submenu fits beside the pointer: the menu is a sheet
  // at the top, and a submenu opens inside it, below its item.
  const SubPlace = narrow ? Fragment : ContextMenu.Portal;
  if (actions === undefined) return children;
  const { characters } = actions;
  const [first] = characters;
  const only = characters.length === 1 ? first : undefined;
  const chosenFor = only === undefined ? [...WAYPOINTS, INFORMATION] : WAYPOINTS;
  const reachable = characters.filter(({ online }) => online !== false);
  const offline = (character: MenuCharacter) =>
    character.online === false && (
      <Text as="span" tone="muted">
        {t("menu.offline")}
      </Text>
    );

  return (
    <ContextMenu.Root
      onOpenChange={(open) => {
        isOpen.current = open;
        if (open) actions.refresh();
        onOpenChange?.(open);
      }}
    >
      <ContextMenu.Trigger
        asChild
        // The end of the long press that opened the menu: without this the browser clicks what is
        // now under the finger, which on a narrow window can be an item. In the capture phase, as
        // the map's zoom stops the events of its own.
        onTouchEndCapture={(event) => {
          if (isOpen.current) event.preventDefault();
        }}
      >
        {children}
      </ContextMenu.Trigger>
      {system !== null && (
        <ContextMenu.Portal>
          <ContextMenu.Content
            className={`${styles.menu ?? ""} ${narrow ? (styles.sheet ?? "") : ""}`}
            collisionPadding={8}
            // Also for the submenus: their events come through here.
            onKeyDownCapture={ignoreKeyRepeat}
          >
            <ContextMenu.Label className={styles.title}>
              <Text as="span" strong>
                {system.name}
              </Text>{" "}
              <SecurityBadge securityStatus={system.securityStatus} band={system.securityBand} />{" "}
              <Text as="span" tone="muted">
                {system.regionName}
              </Text>
            </ContextMenu.Label>
            <ContextMenu.Separator className={styles.separator} />
            {first !== undefined && (
              <>
                {chosenFor.map(([command, label]) => (
                  <ContextMenu.Sub key={command}>
                    <ContextMenu.SubTrigger asChild>
                      <MenuItem>
                        {t(label)}
                        <Text as="span" tone="muted" aria-hidden="true">
                          ›
                        </Text>
                      </MenuItem>
                    </ContextMenu.SubTrigger>
                    <SubPlace>
                      <ContextMenu.SubContent
                        className={`${styles.menu ?? ""} ${narrow ? (styles.inline ?? "") : ""}`}
                        collisionPadding={8}
                      >
                        {only === undefined && command !== "information" && (
                          <ContextMenu.Item
                            asChild
                            disabled={reachable.length === 0}
                            onSelect={() => {
                              for (const character of reachable) {
                                actions.send(command, character, system);
                              }
                            }}
                          >
                            <MenuItem>{t("menu.all")}</MenuItem>
                          </ContextMenu.Item>
                        )}
                        {characters.map((character) => (
                          <ContextMenu.Item
                            key={character.id}
                            asChild
                            disabled={character.online === false}
                            onSelect={() => {
                              actions.send(command, character, system);
                            }}
                          >
                            <MenuItem>
                              <span className={styles.character}>
                                <img
                                  src={characterPortraitUrl(character.id, 32)}
                                  alt=""
                                  width={24}
                                  height={24}
                                />
                                {character.name}
                              </span>
                              {offline(character)}
                            </MenuItem>
                          </ContextMenu.Item>
                        ))}
                      </ContextMenu.SubContent>
                    </SubPlace>
                  </ContextMenu.Sub>
                ))}
                <ContextMenu.Separator className={styles.separator} />
                {only !== undefined && (
                  <ContextMenu.Item
                    asChild
                    disabled={only.online === false}
                    onSelect={() => {
                      actions.send("information", only, system);
                    }}
                  >
                    <MenuItem>
                      {t("menu.information")}
                      {offline(only)}
                    </MenuItem>
                  </ContextMenu.Item>
                )}
              </>
            )}
            <ContextMenu.Item
              asChild
              onSelect={() => {
                actions.copyName(system);
              }}
            >
              <MenuItem>{t("menu.copyName")}</MenuItem>
            </ContextMenu.Item>
            <ContextMenu.Separator className={styles.separator} />
            {(
              [
                ["menu.zkillboard", zkillboardSystemUrl(system.id)],
                ["menu.dotlan", dotlanSystemUrl(system.name)],
              ] as const
            ).map(([label, href]) => (
              <ContextMenu.Item key={label} asChild>
                <MenuItemLink href={href} target="_blank" rel="noopener noreferrer">
                  {t(label)}
                  <Text as="span" tone="muted" aria-hidden="true">
                    ↗
                  </Text>
                </MenuItemLink>
              </ContextMenu.Item>
            ))}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      )}
    </ContextMenu.Root>
  );
}
