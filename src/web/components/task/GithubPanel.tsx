import { useState } from 'react';
import { CheckCircle2, CircleDot, GitPullRequest, XCircle } from 'lucide-react';
import { useSubmitGithubReview, useTaskGithub } from '../../lib/hooks';
import { useT } from '../../i18n';
import { Badge, Button, Dialog, DialogContent, Spinner, Textarea } from '../ui';
import { toast } from 'sonner';

export function GithubPanel({ taskId, open, onOpenChange }: { taskId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const github = useTaskGithub(taskId, open);
  const review = useSubmitGithubReview();
  const [body, setBody] = useState('');
  const data = github.data;

  const submit = (event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT') =>
    review.mutate(
      { taskId, event, body },
      {
        onSuccess: () => {
          toast.success(t('task.githubReviewSent'));
          setBody('');
        },
        onError: (error) => toast.error(error.message),
      },
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('task.github')} width="w-[620px]">
        {github.isLoading ? (
          <div className="flex h-24 items-center justify-center"><Spinner /></div>
        ) : !data?.configured ? (
          <div className="rounded-lg border border-line bg-canvas p-3 text-[11.5px] text-muted">{t('task.githubNoToken')}</div>
        ) : data.error ? (
          <div className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-[11.5px] text-danger">{data.error}</div>
        ) : !data.pull ? (
          <div className="space-y-1 rounded-lg border border-line bg-canvas p-3 text-[11.5px] text-muted">
            <div className="flex items-center gap-1.5 text-ink"><GitPullRequest className="h-3.5 w-3.5" />{t('task.githubNoPr')}</div>
            <div className="font-mono text-[10.5px] text-faint">{data.repo} · {data.branch}</div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg border border-line bg-canvas p-2.5">
              <div className="flex items-center gap-2">
                <GitPullRequest className="h-3.5 w-3.5 text-brand" />
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left text-[12px] text-ink hover:underline"
                  onClick={() => (window.yfy?.openExternal ? void window.yfy.openExternal(data.pull!.url) : window.open(data.pull!.url, '_blank', 'noopener'))}
                >
                  #{data.pull.number} {data.pull.title}
                </button>
                <Badge tone={data.pull.state === 'open' ? 'success' : 'neutral'}>{data.pull.state}</Badge>
              </div>
              <div className="mt-1 font-mono text-[10px] text-faint">{data.repo} · {data.branch}</div>
            </div>

            {data.checks?.length ? (
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">Checks</div>
                <div className="space-y-0.5">
                  {data.checks.map((check) => (
                    <div key={check.name} className="flex items-center gap-1.5 rounded-md bg-canvas px-2 py-1 text-[11px]">
                      {check.conclusion === 'success' ? <CheckCircle2 className="h-3 w-3 text-success" /> : check.conclusion ? <XCircle className="h-3 w-3 text-danger" /> : <CircleDot className="h-3 w-3 text-waiting" />}
                      <span className="min-w-0 flex-1 truncate text-muted">{check.name}</span>
                      <span className="text-[10px] text-faint">{check.conclusion ?? check.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {data.actions?.length ? (
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">Actions</div>
                <div className="space-y-0.5">
                  {data.actions.map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      className="flex w-full items-center gap-1.5 rounded-md bg-canvas px-2 py-1 text-left text-[11px] text-muted hover:text-ink"
                      onClick={() => action.url && (window.yfy?.openExternal ? void window.yfy.openExternal(action.url) : window.open(action.url, '_blank', 'noopener'))}
                    >
                      <span className="min-w-0 flex-1 truncate">{action.name}</span>
                      <span className={action.conclusion === 'success' ? 'text-success' : action.conclusion ? 'text-danger' : 'text-waiting'}>{action.conclusion ?? action.status}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {data.reviews?.length ? (
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">Reviews</div>
                <div className="space-y-0.5">
                  {data.reviews.map((item) => (
                    <div key={item.id} className="rounded-md bg-canvas px-2 py-1 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="text-muted">{item.user ?? 'reviewer'}</span>
                        <span className="text-[10px] text-faint">{item.state}</span>
                      </div>
                      {item.body ? <div className="mt-0.5 whitespace-pre-wrap text-[10.5px] text-faint">{item.body.slice(0, 400)}</div> : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <Textarea value={body} onChange={(event) => setBody(event.target.value)} className="min-h-[80px] text-[11.5px]" placeholder={t('task.githubReviewBody')} />
            <div className="flex justify-end gap-1.5">
              <Button variant="ghost" size="sm" disabled={review.isPending} onClick={() => submit('COMMENT')}>{t('task.githubComment')}</Button>
              <Button variant="secondary" size="sm" disabled={review.isPending} onClick={() => submit('REQUEST_CHANGES')}>{t('task.githubRequestChanges')}</Button>
              <Button variant="primary" size="sm" disabled={review.isPending} onClick={() => submit('APPROVE')}>{t('task.githubApprove')}</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
