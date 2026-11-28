import type { InvoiceDraft, InvoiceItem } from '../types'
import { calendarDate, calendarParts, calendarWeekday, daysInMonth, shiftCalendarMonths } from './calendar'

export interface InvoicePeriodTemplate {
  draft: InvoiceDraft
  firstMonth: string
  defaultMonth: string
}

export interface PeriodDateCheck {
  itemId: string
  sourceDate: string
  targetMonth: string
}

export interface ExtraLesson {
  date: string
  choices: InvoiceItem[]
  suggested: boolean
}

export interface InvoicePeriodPreview {
  month: string
  draft: InvoiceDraft
  checks: PeriodDateCheck[]
  extras: ExtraLesson[]
}

function monthIndex(month: string): number {
  const [year, number] = calendarParts(`${month}-01`)
  return year * 12 + number - 1
}

export function invoicePeriodTemplate(draft: InvoiceDraft, sourceInvoiceDate: string): InvoicePeriodTemplate {
  const months = draft.items.flatMap(({ serviceDate }) => (serviceDate ? [serviceDate.slice(0, 7)] : [])).sort()
  const firstMonth = months[0] ?? sourceInvoiceDate.slice(0, 7)
  const lastMonth = months.at(-1) ?? firstMonth
  const defaultMonth = shiftCalendarMonths(`${lastMonth}-01`, 1).slice(0, 7)
  return { draft: structuredClone(draft), firstMonth, defaultMonth }
}

function weekdayDate(month: string, weekday: number, occurrence: number): string {
  const first = `${month}-01`
  const [year, number] = calendarParts(first)
  const day = 1 + ((weekday - calendarWeekday(first) + 7) % 7) + (occurrence - 1) * 7
  return day <= daysInMonth(year, number) ? calendarDate(year, number, day) : ''
}

function lessonOccurrence(date: string): number {
  return Math.ceil(calendarParts(date)[2] / 7)
}

function lessonDetails(item: InvoiceItem): string {
  const { studentId, lessonType, description, quantity, unit, unitPrice } = item
  return JSON.stringify([studentId, lessonType, description, quantity, unit, unitPrice])
}

export function previewInvoicePeriod(
  template: InvoicePeriodTemplate,
  month = template.defaultMonth,
): InvoicePeriodPreview {
  const delta = monthIndex(month) - monthIndex(template.firstMonth)
  const checks: PeriodDateCheck[] = []
  const extraDates = new Map<string, InvoiceItem[]>()
  const draft = structuredClone(template.draft)
  draft.items = draft.items.map((item) => {
    const sourceDate = item.serviceDate
    if (!sourceDate) {
      checks.push({ itemId: item.id, sourceDate, targetMonth: '' })
      return item
    }
    const shifted = shiftCalendarMonths(sourceDate, delta)
    if (item.unit !== 'Std.') return { ...item, serviceDate: shifted }

    const targetMonth = shifted.slice(0, 7)
    const weekday = calendarWeekday(sourceDate)
    const serviceDate = weekdayDate(targetMonth, weekday, lessonOccurrence(sourceDate))
    if (!serviceDate) checks.push({ itemId: item.id, sourceDate, targetMonth })
    const fifth = weekdayDate(targetMonth, weekday, 5)
    if (fifth && !weekdayDate(sourceDate.slice(0, 7), weekday, 5)) {
      const existing = extraDates.get(fifth) ?? []
      existing.push(item)
      extraDates.set(fifth, existing)
    }
    return { ...item, serviceDate }
  })
  const extras = [...extraDates]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, items]) => {
      const choices = [...new Map(items.map((item) => [lessonDetails(item), item])).values()]
      const weekly = new Set(items.map((item) => lessonOccurrence(item.serviceDate))).size === 4
      return { date, choices, suggested: weekly && choices.length === 1 }
    })
  return { month, draft, checks, extras }
}
