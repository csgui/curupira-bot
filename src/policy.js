// The policy is deliberately independent of GitHub transport.
// All PR authors are evaluated, including maintainers and bots.
export function evaluateAuthorization(pr, repository) {
  if (!pr || pr.state !== 'OPEN') return { status: 'skipped', reasons: [] };
  const links = pr.closingIssuesReferences;
  if (!links || !Array.isArray(links.nodes) || links.pageInfo?.hasNextPage) {
    throw new Error('Incomplete linked issue data');
  }
  if (!pr.author?.login) throw new Error('Missing PR author');
  const reasons = [];
  if (links.nodes.length === 0) reasons.push({ code: 'NO_LINKED_ISSUE' });
  for (const issue of links.nodes) {
    if (!issue?.repository?.nameWithOwner || !Number.isSafeInteger(issue.number)) {
      throw new Error('Incomplete issue data');
    }
    const label = issue.repository.nameWithOwner.toLowerCase() === repository.toLowerCase()
      ? '#' + issue.number : issue.repository.nameWithOwner + '#' + issue.number;
    if (issue.repository.nameWithOwner.toLowerCase() !== repository.toLowerCase()) {
      reasons.push({ code: 'CROSS_REPOSITORY_ISSUE', issue: label });
      continue;
    }
    if (issue.state !== 'OPEN') {
      reasons.push({ code: 'ISSUE_NOT_OPEN', issue: label });
      continue;
    }
    const assignees = issue.assignees;
    if (!assignees || !Array.isArray(assignees.nodes) || assignees.pageInfo?.hasNextPage) {
      throw new Error('Incomplete issue assignee data');
    }
    if (!assignees.nodes.length) reasons.push({ code: 'ISSUE_UNASSIGNED', issue: label });
    else if (!assignees.nodes.some(user => user?.login?.toLowerCase() === pr.author.login.toLowerCase())) {
      reasons.push({ code: 'AUTHOR_NOT_ASSIGNED', issue: label });
    }
  }
  return { status: reasons.length ? 'unauthorized' : 'authorized', reasons };
}

export const REPORT_MARKER = '<!-- curupira:authorization:v1 -->';

export function renderReport(result) {
  if (result.status === 'authorized') {
    return REPORT_MARKER + '\n## Curupira — PR authorization\n\n✅ **Authorized (dry run)**\n\nThis PR now satisfies the linked-issue assignment policy. No changes were made to the PR.';
  }
  const lines = result.reasons.map(({code,issue}) => {
    switch (code) {
      case 'NO_LINKED_ISSUE': return '- No linked issue was found. Link an open issue using **Closes #123** in the PR description (replace 123 with the issue number), or ask a maintainer to link it.';
      case 'CROSS_REPOSITORY_ISSUE': return '- ' + issue + ': the linked issue must belong to this repository.';
      case 'ISSUE_NOT_OPEN': return '- ' + issue + ': the linked issue is not open.';
      case 'ISSUE_UNASSIGNED': return '- ' + issue + ': the linked issue has no assignee.';
      case 'AUTHOR_NOT_ASSIGNED': return '- ' + issue + ': the PR author is not assigned to this issue.';
      default: throw new Error('Unknown policy result');
    }
  });
  return REPORT_MARKER + '\n## Curupira — PR authorization\n\n⚠️ **Unauthorized (dry run)**\n\n' + lines.join('\n') + '\n\nAsk a maintainer to assign the appropriate issue to the PR author. Then edit the PR description to trigger a new check.\n\n**Dry-run mode:** this pull request has not been closed or blocked.';
}
