// URL builders for page links and redirects (one place for every path pattern of the UI).

export function projectUrls(pid: string) {
  const base = `/projects/${pid}` as const;
  return {
    testcases: `${base}/testcases`,
    newTestCase: `${base}/testcases/new`,
    bulkConfirm: `${base}/testcases/bulk-confirm`,
    tokens: `${base}/tokens`,
    newToken: `${base}/tokens/new`,
    revokeConfirm: (tokenId: string) => `${base}/tokens/${tokenId}/revoke-confirm` as const,
  } as const;
}

export function testCaseUrls(pid: string, id: string) {
  const base = `/projects/${pid}/testcases/${id}` as const;
  return {
    detail: base,
    tab: (tab: string) => `${base}?tab=${tab}` as const,
    edit: `${base}/edit`,
    statusConfirm: `${base}/status-confirm`,
    acceptFingerprintConfirm: `${base}/accept-fingerprint-confirm`,
    adoptObservationConfirm: `${base}/adopt-observation-confirm`,
  } as const;
}

export const userEditUrl = (id: string) => `/admin/users/${id}/edit` as const;
