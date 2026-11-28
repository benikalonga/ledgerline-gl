import { ledgerCommands } from '../domain/ledger';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...ledgerCommands,
};
