import { useQuery } from '@tanstack/react-query';
import { members } from '@/lib/api';
import { useMe } from '@/lib/use-me';

/** Teammates a call can be given to: the whole team for someone who may list it, else just themselves. */
export function useAssignees(): { id: string; name: string }[] {
  const me = useMe();
  const permissions = me.data?.activeOrganization?.permissions ?? [];
  const team = useQuery({ queryKey: ['calls', 'team'], queryFn: members, enabled: permissions.includes('users.read'), staleTime: 60_000 });
  const mine = me.data ? [{ id: me.data.user.id, name: 'Me' }] : [];
  if (!team.data) return mine;
  return team.data.members.filter((m) => m.status === 'active').map((m) => ({ id: m.userId, name: m.userId === me.data?.user.id ? `${m.name} (me)` : m.name }));
}
