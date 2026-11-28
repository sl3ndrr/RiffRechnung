import type { DocumentContent, Invoice } from '../types'

export function documentContent(invoice: Invoice): DocumentContent {
  const content = structuredClone(invoice)
  const administrationKeys = [
    'status',
    'paidAt',
    'sentAt',
    'updatedAt',
    'versionId',
    'correction',
    'issuedAmounts',
    'claimState',
    'archived',
    'openAmountCents',
  ]
  if (invoice.stateModel === 'derived-v1') administrationKeys.push('year')
  administrationKeys.push('snapshot', 'draftPrintSnapshot', 'period')
  for (const key of administrationKeys) Reflect.deleteProperty(content, key)
  return content
}
