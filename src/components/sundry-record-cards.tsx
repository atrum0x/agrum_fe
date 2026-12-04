import React from "react"
import { IconX } from "@tabler/icons-react"
import { useQueryClient } from "@tanstack/react-query"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldLabel } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { LovSelect } from "@/components/lov-select"
import {
    getSearchSundryRecordsQueryKey,
    useChangeSundryDay,
    useGetSundryRecordHistory,
} from "@/api/generated/endpoints/sundry-record-controller/sundry-record-controller"
import type { SundryRecordChangeDto, SundryRecordDto } from "@/api/generated/models"
import {
    dayClassificationLabels,
    formatDate,
    formatDateTime,
    optionsOf,
    toList,
    type DayClassification,
} from "@/lib/weight-format"

const MAX_REASON_LENGTH = 300

const actionLabels: Record<NonNullable<SundryRecordChangeDto["action"]>, string> = {
    CHANGE_DAY: "Day Changed",
    UPDATED: "Updated by Correct Attendance",
    REMOVED: "Removed",
}

const dayLabel = (day?: DayClassification) => day ? dayClassificationLabels[day] : "—"

const useEscape = (onClose: () => void) => React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return
        // Escape inside an open Select closes only the Select
        if (document.activeElement?.closest("[role=listbox]")) return
        onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
}, [onClose])

const Detail = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="min-w-0">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="truncate text-sm font-medium">{children}</p>
    </div>
)

const RecordDetails = ({ record }: { record: SundryRecordDto }) => (
    <div className="grid gap-4 rounded-xl bg-muted/50 p-4 sm:grid-cols-2">
        <Detail label="Worker">{record.employeeCode} · {record.employeeName}</Detail>
        <Detail label="Attendance Date">{formatDate(record.attendanceDate)}</Detail>
        <Detail label="Work Type">{record.workTypeName || record.workType}</Detail>
        <Detail label="Site / Division">
            {record.estateName || record.estateId} · {record.divisionDescription || record.divisionCode}
        </Detail>
    </div>
)

/**
 * Change Day pop-up (FSD v2.8 section 2.11 B.3): Full Day / Half Day with a reason (SR-04..SR-06).
 * Mount it only while it should be shown.
 */
export const ChangeSundryDayCard = ({
    record,
    onClose,
    onSaved,
}: {
    record: SundryRecordDto
    onClose: () => void
    onSaved?: (message: string) => void
}) => {
    const queryClient = useQueryClient()
    const current = record.dayType as DayClassification | undefined
    // The other day is the usual change; Full Day undoes an earlier change
    const [dayType, setDayType] = React.useState<DayClassification | "">(current === "HALF_DAY" ? "FULL_DAY" : "HALF_DAY")
    const [reason, setReason] = React.useState("")
    const [validationError, setValidationError] = React.useState<string | null>(null)
    const [showInvalid, setShowInvalid] = React.useState(false)
    const changeDay = useChangeSundryDay()
    useEscape(onClose)

    const trimmedReason = reason.trim()

    const handleSubmit = (event: React.FormEvent) => {
        event.preventDefault()
        setShowInvalid(true)
        const problem = !dayType || dayType === current ? "Please select a different Day."
            : !trimmedReason ? "Please enter the reason for the change." : null
        setValidationError(problem)
        if (problem) return

        changeDay.mutate({
            sundryId: record.sundryId!,
            // SR-06: refused if the record changed since this list was loaded
            data: { dayType: dayType || undefined, changeReason: trimmedReason, rowVersion: record.rowVersion },
        }, {
            onSuccess: () => {
                void queryClient.invalidateQueries({ queryKey: getSearchSundryRecordsQueryKey().slice(0, 1) })
                onSaved?.(`${record.employeeCode} on ${formatDate(record.attendanceDate)} is now ${dayLabel(dayType || undefined)}.`)
                onClose()
            },
        })
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-background/80 backdrop-blur-sm" onClick={onClose} />
            <Card className="relative z-10 flex max-h-full w-full max-w-lg flex-col shadow-xl">
                <form onSubmit={handleSubmit} className="flex min-h-0 flex-col gap-4">
                    <CardHeader className="border-b">
                        <CardTitle>Change Day</CardTitle>
                        <CardDescription>Currently {dayLabel(current)}. The change is kept in the history.</CardDescription>
                        <CardAction>
                            <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close">
                                <IconX />
                            </Button>
                        </CardAction>
                    </CardHeader>

                    <CardContent className="flex min-h-0 flex-col gap-4 overflow-y-auto">
                        {validationError && (
                            <div className="rounded-md bg-destructive/15 p-3 text-sm font-medium text-destructive">
                                {validationError}
                            </div>
                        )}
                        <RecordDetails record={record} />
                        <Field>
                            <FieldLabel htmlFor="sundry-change-day" className="text-muted-foreground">Day *</FieldLabel>
                            <LovSelect
                                id="sundry-change-day"
                                value={dayType}
                                onValueChange={setDayType}
                                options={optionsOf(dayClassificationLabels)}
                                invalid={showInvalid && (!dayType || dayType === current)}
                            />
                        </Field>
                        <Field>
                            <FieldLabel htmlFor="sundry-change-reason" className="text-muted-foreground">Change Reason *</FieldLabel>
                            <Textarea
                                id="sundry-change-reason"
                                autoFocus
                                maxLength={MAX_REASON_LENGTH}
                                placeholder="Why does the day change?"
                                value={reason}
                                onChange={(event) => setReason(event.target.value)}
                                aria-invalid={showInvalid && !trimmedReason}
                                className="bg-background"
                            />
                            <p className="text-right text-sm text-muted-foreground">{reason.length}/{MAX_REASON_LENGTH}</p>
                        </Field>
                    </CardContent>

                    <CardFooter className="justify-end gap-2 border-t">
                        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                        <Button type="submit" disabled={changeDay.isPending}>
                            {changeDay.isPending ? "Saving..." : "Save"}
                        </Button>
                    </CardFooter>
                </form>
            </Card>
        </div>
    )
}

/**
 * View History (FSD v2.8 section 2.11 C): every Day change, and any update or removal caused by
 * Correct Attendance or Delete, newest first. Mount it only while it should be shown.
 */
export const SundryHistoryCard = ({ record, onClose }: { record: SundryRecordDto; onClose: () => void }) => {
    const { data: response, isLoading } = useGetSundryRecordHistory(record.sundryId!)
    const changes = toList<SundryRecordChangeDto>(response)
    useEscape(onClose)

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-background/80 backdrop-blur-sm" onClick={onClose} />
            <Card className="relative z-10 flex max-h-full w-full max-w-2xl flex-col shadow-xl">
                <CardHeader className="border-b">
                    <CardTitle>Sundry Record History</CardTitle>
                    <CardDescription>
                        Recorded by {record.recordedBy || "—"} on {formatDateTime(record.recordedAt)}. Started as Full Day.
                    </CardDescription>
                    <CardAction>
                        <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close">
                            <IconX />
                        </Button>
                    </CardAction>
                </CardHeader>

                <CardContent className="flex min-h-0 flex-col gap-4 overflow-y-auto pb-4">
                    <RecordDetails record={record} />
                    <div className="rounded-lg border">
                        {changes.map((change) => (
                            <div key={change.changeId} className="flex flex-col gap-1 border-b px-3 py-2 text-sm last:border-b-0">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <Badge variant="outline">{change.action ? actionLabels[change.action] : ""}</Badge>
                                    <span className="text-muted-foreground">{change.changedBy} · {formatDateTime(change.changedAt)}</span>
                                </div>
                                {change.action === "CHANGE_DAY" && (
                                    <p className="text-muted-foreground">
                                        Day {dayLabel(change.oldDayType)} → <span className="text-foreground">{dayLabel(change.newDayType)}</span>
                                    </p>
                                )}
                                {change.details && <p className="text-muted-foreground">{change.details}</p>}
                                {change.changeReason && <p className="wrap-break-word">{change.changeReason}</p>}
                            </div>
                        ))}
                        {changes.length === 0 && (
                            <p className="p-4 text-center text-sm text-muted-foreground">
                                {isLoading ? "Loading..." : "No changes. The Day is still as recorded."}
                            </p>
                        )}
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}
