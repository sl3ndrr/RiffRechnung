import { useId } from 'react'
import { mailboxError } from '../lib/mailbox'
import type { Address } from '../types'
import { OptionalFields } from './OptionalFields'

type Contact = { address: Address; email: string; phone: string }

export function ContactFields({ contact, onChange }: { contact: Contact; onChange: (value: Contact) => void }) {
  const emailError = mailboxError(contact.email)
  const emailHint = useId()
  const expanded = Boolean(contact.email || contact.phone || Object.values(contact.address).some(Boolean))
  const address = (field: keyof Address, value: string) =>
    onChange({ ...contact, address: { ...contact.address, [field]: value } })

  return (
    <OptionalFields title="Kontakt & Anschrift" expanded={expanded} error={emailError}>
      <div className="form-grid form-grid--2">
        <label className="field">
          <span>E-Mail</span>
          <input
            type="text"
            inputMode="email"
            value={contact.email}
            aria-invalid={Boolean(emailError)}
            aria-describedby={emailError ? emailHint : undefined}
            onChange={(event) => onChange({ ...contact, email: event.target.value })}
          />
        </label>
        <label className="field">
          <span>Telefon</span>
          <input
            type="tel"
            value={contact.phone}
            onChange={(event) => onChange({ ...contact, phone: event.target.value })}
          />
        </label>
        {emailError && (
          <p id={emailHint} className="field--full field-error" role="alert">
            {emailError}
          </p>
        )}
        <label className="field field--full">
          <span>Straße &amp; Hausnummer</span>
          <input value={contact.address.street} onChange={(event) => address('street', event.target.value)} />
        </label>
        <label className="field">
          <span>PLZ</span>
          <input
            inputMode="numeric"
            value={contact.address.postalCode}
            onChange={(event) => address('postalCode', event.target.value)}
          />
        </label>
        <label className="field">
          <span>Ort</span>
          <input value={contact.address.city} onChange={(event) => address('city', event.target.value)} />
        </label>
      </div>
    </OptionalFields>
  )
}
