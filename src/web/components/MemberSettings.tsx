import { useState } from 'react';
import { Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { useAddMember, useDeleteMember, useMembers } from '../lib/hooks';
import { useT } from '../i18n';
import { Button, Input, Spinner } from './ui';

const ROLES = ['admin', 'member', 'viewer'] as const;

export function MemberSettings() {
  const t = useT();
  const members = useMembers();
  const add = useAddMember();
  const remove = useDeleteMember();
  const [name, setName] = useState('');
  const [role, setRole] = useState<'admin' | 'member' | 'viewer'>('member');

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <UserPlus className="h-3.5 w-3.5 text-brand" />
        <h2 className="text-[13px] font-semibold text-ink">{t('settings.members')}</h2>
        <span className="ml-auto text-[10px] text-faint">{t('settings.membersHint')}</span>
      </div>
      <div className="mt-2.5 space-y-1">
        {members.isLoading ? (
          <div className="flex h-12 items-center justify-center"><Spinner /></div>
        ) : (members.data?.members ?? []).length ? (
          members.data!.members.map((member) => (
            <div key={member.id} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brandSoft text-[10px] font-semibold text-brand">
                {member.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate text-ink">{member.name}</span>
              <span className="rounded bg-canvas px-1.5 py-0.5 text-[9.5px] uppercase text-muted">{member.role}</span>
              <button type="button" className="text-faint hover:text-danger" onClick={() => remove.mutate(member.id)}>
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))
        ) : (
          <div className="text-[10.5px] text-faint">{t('settings.noMembers')}</div>
        )}
      </div>
      <div className="mt-2 flex items-center gap-1.5">
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('settings.memberName')}
          className="h-7 flex-1 text-[10.5px]"
          onKeyDown={(event) => {
            if (event.key === 'Enter') add.mutate({ name: name.trim(), role });
          }}
        />
        <select
          value={role}
          onChange={(event) => setRole(event.target.value as typeof role)}
          className="h-7 rounded-md border border-line bg-canvas px-2 text-[10.5px] text-ink"
        >
          {ROLES.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
        <Button
          variant="secondary"
          size="sm"
          disabled={!name.trim() || add.isPending}
          onClick={() =>
            add.mutate(
              { name: name.trim(), role },
              {
                onSuccess: () => {
                  setName('');
                  toast.success(t('settings.memberAdded'));
                },
                onError: (error) => toast.error(error.message),
              },
            )
          }
        >
          {t('settings.addMember')}
        </Button>
      </div>
    </section>
  );
}
