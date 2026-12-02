'use client';

// Server-known values the agent app's client components need (set by
// AgentDocument from the server layout) — currently the app version, read
// from package.json, shown in the Account dropdown.
import { createContext, useContext } from 'react';

type Meta = { version: string };
const Ctx = createContext<Meta>({ version: '' });

export function AgentMetaProvider({ version, children }: Meta & { children: React.ReactNode }) {
  return <Ctx.Provider value={{ version }}>{children}</Ctx.Provider>;
}

export const useAgentMeta = () => useContext(Ctx);
