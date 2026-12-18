import { createHash } from 'node:crypto';
import type { SecretStorage } from 'vscode';
import { isRoleId } from '../roles/roleId';

export interface PhoneBotRecord {
  workspaceId: string;
  roleId: string;
  botUsername: string;
  botId: number;
  ownerId: number;
}

export interface SavedPhoneBot extends PhoneBotRecord {
  token: string;
}

function prefix(workspaceId: string): string {
  return `ritemark.phone.${createHash('sha256').update(workspaceId).digest('hex')}.`;
}

export function isPhoneBotSecret(workspaceId: string, name: string): boolean {
  const start = prefix(workspaceId);
  return name.startsWith(start) && isRoleId(name.slice(start.length));
}

function key(workspaceId: string, roleId: string): string {
  if (!isRoleId(roleId)) throw new Error('Invalid phone role ID.');
  return prefix(workspaceId) + roleId;
}

function valid(bot: SavedPhoneBot): boolean {
  return typeof bot?.workspaceId === 'string' && typeof bot.roleId === 'string' && isRoleId(bot.roleId)
    && typeof bot.botUsername === 'string' && bot.botUsername.length > 0
    && Number.isSafeInteger(bot.botId) && bot.botId > 0
    && Number.isSafeInteger(bot.ownerId) && bot.ownerId > 0
    && typeof bot.token === 'string' && bot.token.length > 0;
}

/** All saved phone credentials, including the owner ID, live in one secret per folder and role. */
export class PhoneBots {
  constructor(private readonly secrets: Pick<SecretStorage, 'get' | 'store' | 'delete' | 'keys'>) {}

  async save(record: PhoneBotRecord, token: string): Promise<void> {
    const { workspaceId, roleId, botUsername, botId, ownerId } = record;
    const bot = { workspaceId, roleId, botUsername, botId, ownerId, token };
    if (!valid(bot)) throw new Error('Invalid phone bot.');
    try {
      await this.secrets.store(key(workspaceId, roleId), JSON.stringify(bot));
    } catch {
      throw new Error('Could not save phone bot.');
    }
  }

  async load(workspaceId: string, roleId: string): Promise<SavedPhoneBot | undefined> {
    const name = key(workspaceId, roleId);
    try {
      const value = await this.secrets.get(name);
      if (value === undefined) return undefined;
      const bot = JSON.parse(value) as SavedPhoneBot;
      if (valid(bot) && bot.workspaceId === workspaceId && bot.roleId === roleId) {
        const { botUsername, botId, ownerId, token } = bot;
        return { workspaceId, roleId, botUsername, botId, ownerId, token };
      }
    } catch {
      throw new Error('Could not read phone bot.');
    }
    throw new Error('Invalid saved phone bot.');
  }

  async list(workspaceId: string): Promise<SavedPhoneBot[]> {
    let names: string[];
    try {
      names = await this.secrets.keys();
    } catch {
      throw new Error('Could not list phone bots.');
    }
    const folderPrefix = prefix(workspaceId);
    const bots: SavedPhoneBot[] = [];
    for (const name of names) {
      if (!name.startsWith(folderPrefix)) continue;
      const roleId = name.slice(folderPrefix.length);
      if (!isRoleId(roleId)) continue;
      // One damaged entry must not stop every other role's bot.
      const bot = await this.load(workspaceId, roleId).catch(() => undefined);
      if (bot) bots.push(bot);
    }
    return bots;
  }

  async remove(workspaceId: string, roleId: string): Promise<void> {
    const name = key(workspaceId, roleId);
    try {
      await this.secrets.delete(name);
    } catch {
      throw new Error('Could not remove phone bot.');
    }
  }
}
