import type {
  Session,
  SessionId,
  SessionMetadata,
} from "@yomawari/shared/domain/identity/session.entity";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  LINKED_SESSION_REPOSITORY_TOKEN,
  type LinkedSession,
  type LinkedSessionRepository,
} from "./linked-session-repository.port";
import { SESSION_REPOSITORY_TOKEN, type SessionRepository } from "./session-repository.port";
import { SESSION_USECASE_TOKEN, type SessionUseCase } from "./session.usecase";

/** Bounds what one browser makes the server ask ESI. */
export const MAX_LINKED_CHARACTERS = 19;

/** `session` is null when the character must log in again. */
export interface LinkedCharacter {
  readonly characterId: CharacterId;
  readonly characterName: string;
  readonly session: SessionMetadata | null;
}

/** The characters added to a browser next to the one it logged in with (ADR 0034). */
@injectable()
export class LinkedCharactersUseCase {
  constructor(
    @inject(LINKED_SESSION_REPOSITORY_TOKEN) private readonly links: LinkedSessionRepository,
    @inject(SESSION_REPOSITORY_TOKEN)
    private readonly stored: Pick<SessionRepository, "put" | "delete">,
    @inject(SESSION_USECASE_TOKEN)
    private readonly sessions: Pick<SessionUseCase, "currentById" | "logOutById">,
  ) {}

  async of(main: SessionMetadata): Promise<readonly LinkedCharacter[]> {
    const linked = await this.links.get(main.id);
    return Promise.all(
      linked.map(async ({ sessionId, characterId, characterName }) => ({
        characterId,
        characterName,
        session: await this.sessions.currentById(sessionId),
      })),
    );
  }

  /** The active session of the main character or of one added to it, or null for any other. */
  async sessionOf(
    main: SessionMetadata,
    characterId: CharacterId,
  ): Promise<SessionMetadata | null> {
    if (characterId === main.characterId) return main;
    const link = (await this.links.get(main.id)).find((it) => it.characterId === characterId);
    return link === undefined ? null : this.sessions.currentById(link.sessionId);
  }

  /** False when there is no room. A character added before gets the new login. */
  async add(main: SessionMetadata, session: Session): Promise<boolean> {
    const linked = await this.links.get(main.id);
    const at = linked.findIndex((it) => it.characterId === session.characterId);
    if (at === -1 && linked.length >= MAX_LINKED_CHARACTERS) return false;
    const link = {
      sessionId: session.id,
      characterId: session.characterId,
      characterName: session.characterName,
    };
    await this.stored.put(session);
    try {
      await this.links.put(
        main.id,
        at === -1 ? [...linked, link] : linked.with(at, link),
        main.expiresAt,
      );
    } catch (error) {
      await this.stored.delete(session.id);
      throw error;
    }
    const replaced = linked[at];
    if (replaced !== undefined) await this.stored.delete(replaced.sessionId);
    return true;
  }

  /** Ends the character's login in this browser only. What is saved for it stays. */
  async remove(main: SessionMetadata, characterId: CharacterId): Promise<void> {
    const linked = await this.links.get(main.id);
    const link = linked.find((it) => it.characterId === characterId);
    if (link === undefined) return;
    await this.sessions.logOutById(link.sessionId);
    await this.links.put(
      main.id,
      linked.filter((it) => it !== link),
      main.expiresAt,
    );
  }

  /**
   * Hands the list to the session that replaces `oldId` in the same browser. A character that was
   * added and is now the main one leaves the list.
   */
  async carryOver(oldId: SessionId, next: Session): Promise<void> {
    const linked = await this.links.get(oldId);
    if (linked.length === 0) return;
    const kept: LinkedSession[] = [];
    for (const link of linked) {
      if (link.characterId === next.characterId) await this.stored.delete(link.sessionId);
      else kept.push(link);
    }
    if (kept.length > 0) await this.links.put(next.id, kept, next.expiresAt);
    await this.links.delete(oldId);
  }
}

export const LINKED_CHARACTERS_USECASE_TOKEN = createToken<LinkedCharactersUseCase>(
  "identity.LinkedCharactersUseCase",
);
