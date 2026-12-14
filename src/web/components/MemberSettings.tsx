import { useState } from 'react';
import { KeyRound, Save, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { useAddMember, useDeleteMember, useMembers, useUpdateMember } from '../lib/hooks';
import { useT } from '../i18n';
import { Button, Input, Spinner } from './ui';

const ROLES = ['admin', 'member', 'viewer'] as const;

function formatWhen(ts: number | null | undefined): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return '';
  }
}

/**
 * One row per teammate. The interesting part is the sign-in pair: a member
 * only exists as a login once it has both a username and a password, and the
 * password field always starts empty so an accidental save cannot reset it.
 */
function MemberRow({ member }: { member: { id: string; name: string; role: string; username?: string | null; lastLoginAt?: number | null } }) {
  const t = useT();
  const update = useUpdateMember();
  const remove = useDeleteMember();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(member.name);
  const [role, setRole] = useState(member.role);
  const [username, setUsername] = useState(member.username ?? '');
  const [password, setPassword] = useState('');

  const save = () => {
    if (password && password.length < 8) {
      toast.error(t('settings.memberPasswordTooShort'));
      return;
    }
    update.mutate(
      {
        id: member.id,
        name: name.trim(),
        role,
        username: username.trim() || null,
        ...(password ? { password } : {}),
      },
      {
        onSuccess: () => {
          setPassword('');
          setOpen(false);
          toast.success(t('settings.memberUpdated'));
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  return (
    <div className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px]">
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brandSoft text-[10px] font-semibold text-brand">
          {member.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 truncate text-ink">{member.name}</span>
        {member.username ? (
          <span className="text-[10px] text-faint">@{member.username}</span>
        ) : (
          <span className="text-[10px] text-faint">{t('settings.memberNoLogin')}</span>
        )}
        <span className="rounded bg-canvas px-1.5 py-0.5 text-[9.5px] uppercase text-muted">{member.role}</span>
        <button type="button" className="text-faint hover:text-ink" onClick={() => setOpen((value) => !value)}>
          <KeyRound className="h-3 w-3" />
        </button>
        <button type="button" className="text-faint hover:text-danger" onClick={() => remove.mutate(member.id)}>
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
      <div className="mt-1 pl-8 text-[10px] text-faint">
        {member.lastLoginAt ? t('settings.memberLastLogin', { when: formatWhen(member.lastLoginAt) }) : t('settings.memberNeverLogin')}
      </div>

      {open ? (
        <div className="mt-2 space-y-1.5 border-t border-line pt-2">
          <div className="flex items-center gap-1.5">
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder={t('settings.memberName')} className="h-7 flex-1 text-[10.5px]" />
            <select
              value={role}
              onChange={(event) => setRole(event.target.value)}
              className="h-7 rounded-md border border-line bg-canvas px-2 text-[10.5px] text-ink"
            >
              {ROLES.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder={t('settings.memberUsername')}
              className="h-7 flex-1 text-[10.5px]"
            />
            <Input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={t('settings.memberPasswordHint')}
              className="h-7 flex-1 text-[10.5px]"
            />
            <Button variant="secondary" size="sm" disabled={update.isPending} onClick={save}>
              <Save className="h-3 w-3" />
              {t('settings.saveMember')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function MemberSettings() {
  const t = useT();
  const members = useMembers();
  const add = useAddMember();
  const [name, setName] = useState('');
  const [role, setRole] = useState<'admin' | 'member' | 'viewer'>('member');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const submit = () => {
    if (password && password.length < 8) {
      toast.error(t('settings.memberPasswordTooShort'));
      return;
    }
    add.mutate(
      { name: name.trim(), role, ...(username.trim() ? { username: username.trim(), password } : {}) },
      {
        onSuccess: () => {
          setName('');
          setUsername('');
          setPassword('');
          toast.success(t('settings.memberAdded'));
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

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
          members.data!.members.map((member) => <MemberRow key={member.id} member={member} />)
        ) : (
          <div className="text-[10.5px] text-faint">{t('settings.noMembers')}</div>
        )}
      </div>
      <div className="mt-3 space-y-1.5 border-t border-line pt-3">
        <div className="flex items-center gap-1.5">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('settings.memberName')}
            className="h-7 flex-1 text-[10.5px]"
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit();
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
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder={t('settings.memberUsername')}
            className="h-7 flex-1 text-[10.5px]"
          />
          <Input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={t('settings.memberPasswordHint')}
            className="h-7 flex-1 text-[10.5px]"
            disabled={!username.trim()}
          />
          <Button variant="secondary" size="sm" disabled={!name.trim() || add.isPending} onClick={submit}>
            {t('settings.addMember')}
          </Button>
        </div>
        <p className="text-[10px] leading-4 text-faint">{t('settings.memberRoles')}</p>
      </div>
    </section>
  );
}
