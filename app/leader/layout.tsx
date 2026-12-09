import { TRACKER_METADATA, TRACKER_VIEWPORT } from '@/app/lib/trackerMetadata';
import AgentDocument from '@/app/components/agent/AgentDocument';

export const metadata = TRACKER_METADATA;
export const viewport = TRACKER_VIEWPORT;

export default function LeaderLayout({ children }: { children: React.ReactNode }) {
  return <AgentDocument>{children}</AgentDocument>;
}
