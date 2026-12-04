import React from "react"
import { format, parseISO, subDays } from "date-fns"
import { IconSearch, IconX } from "@tabler/icons-react"
import { useQueryClient } from "@tanstack/react-query"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { LovSelect, type LovOption } from "@/components/lov-select"
import { divisionOptions, estateOptions, fieldOptions, workTypeOptions } from "@/lib/lov-options"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
    getGetAvailableWorkersQueryKey,
    getSearchAttendanceQueryKey,
    useGetAttendanceDefaults,
    useGetAvailableWorkers,
    useRecordAttendance,
} from "@/api/generated/endpoints/attendance-controller/attendance-controller"
import { useGetAllEstates } from "@/api/generated/endpoints/estate-controller/estate-controller"
import { useGetDivisions } from "@/api/generated/endpoints/division-controller/division-controller"
import { useGetFields } from "@/api/generated/endpoints/field-controller/field-controller"
import { useGetWorkTypes } from "@/api/generated/endpoints/work-type-controller/work-type-controller"
import {
    AttendanceWorkerRequestAttendanceCategory,
    type AttendanceDefaultsDto,
    type AttendanceWorkerDto,
    type DivisionDto,
    type Estate,
    type FieldDto,
    type WorkTypeDto,
} from "@/api/generated/models"

type Category = AttendanceWorkerRequestAttendanceCategory

const categoryLabels: Record<Category, string> = {
    REGULAR: "Regular",
    SEASONAL: "Seasonal",
    LENT: "Lent",
    BORROWED: "Borrowed",
}

const categoryOptions: LovOption<Category>[] = Object.values(AttendanceWorkerRequestAttendanceCategory)
    .map((value) => ({ value, label: categoryLabels[value] }))

type TickedWorker = { worker: AttendanceWorkerDto; category: Category | "" }

type SelectedWorkType = { code: string; weighed: boolean }

/**
 * Why a worker cannot be ticked for this work type on this day (FSD v2.8 CR-05), or null.
 * AT-02: once per work type a day. AT-20: at most one work type that is weighed.
 */
const blockReason = (worker: AttendanceWorkerDto, workType?: SelectedWorkType) => {
    if (!workType) return null
    const marked = worker.marked ?? []
    const same = marked.find((entry) => entry.workType === workType.code)
    if (same) return `Already marked for ${same.workTypeName || same.workType}`
    if (workType.weighed && marked.some((entry) => entry.weighingRequired)) {
        return "Already marked for a weighed work type"
    }
    return null
}

const markedNote = (worker: AttendanceWorkerDto) => {
    const names = (worker.marked ?? []).map((entry) => entry.workTypeName || entry.workType)
    return names.length ? `Already marked: ${names.join(", ")}` : null
}

const toList = <T,>(response: unknown): T[] => {
    if (Array.isArray(response)) return response as T[]
    if (response && typeof response === "object" && "data" in response) {
        return Array.isArray(response.data) ? response.data as T[] : []
    }
    return []
}

const toValue = <T,>(response: unknown): T | undefined => {
    if (response && typeof response === "object" && "data" in response && "status" in response) {
        return response.data as T
    }
    return response as T | undefined
}

/**
 * Record one batch: one working site, work type, division and field for all ticked workers (FSD 2.6).
 * Mount it only while it should be shown.
 */
export const RecordAttendanceCard = ({
    onClose,
    onSaved,
}: {
    onClose: () => void
    onSaved?: (count: number) => void
}) => {
    const queryClient = useQueryClient()
    // null = not chosen by the user yet, so the default applies
    const [chosenEstateId, setChosenEstateId] = React.useState<string | null>(null)
    const [workType, setWorkType] = React.useState("")
    // FSD v2.8 CR-07: Yesterday only for work types with Backdate Attendance
    const [chosenDay, setChosenDay] = React.useState<"today" | "yesterday">("today")
    const [chosenDivisionCode, setChosenDivisionCode] = React.useState<string | null>(null)
    const [chosenFieldCode, setChosenFieldCode] = React.useState<string | null>(null)
    const [search, setSearch] = React.useState("")
    // Keyed by EMP No; kept while the search changes
    const [ticked, setTicked] = React.useState<Map<string, TickedWorker>>(new Map())
    const [showInvalid, setShowInvalid] = React.useState(false)
    const [isConfirming, setIsConfirming] = React.useState(false)
    const { mutate: recordAttendance, isPending } = useRecordAttendance()

    const { data: defaultsResponse } = useGetAttendanceDefaults()
    const defaults = toValue<AttendanceDefaultsDto>(defaultsResponse)
    const { data: estatesResponse } = useGetAllEstates()
    // AT-05: only Active sites can take new attendance
    const estates = React.useMemo(
        () => toList<Estate>(estatesResponse).filter((estate) => estate.active),
        [estatesResponse])

    // Working Site defaults to the supervisor's default site
    const defaultEstateId = estates.some((estate) => estate.id === defaults?.defaultEstateId)
        ? defaults?.defaultEstateId ?? ""
        : ""
    const estateId = chosenEstateId ?? defaultEstateId

    const { data: workTypesResponse, isSuccess: workTypesLoaded } = useGetWorkTypes(estateId, {
        query: { enabled: Boolean(estateId) },
    })
    const workTypes = estateId ? toList<WorkTypeDto>(workTypesResponse) : []
    const selectedWorkType = workTypes.find((item) => item.workTypeCode === workType)
    const canBackdate = Boolean(selectedWorkType?.backdateAttendance)
    const day = canBackdate ? chosenDay : "today"
    const todayIso = defaults?.today
    const yesterdayIso = todayIso ? format(subDays(parseISO(todayIso), 1), "yyyy-MM-dd") : undefined
    const attendanceDate = day === "yesterday" ? yesterdayIso : undefined
    const workTypeRule: SelectedWorkType | undefined = selectedWorkType?.workTypeCode
        ? { code: selectedWorkType.workTypeCode, weighed: Boolean(selectedWorkType.weighingRequired) }
        : undefined
    const { data: divisionsResponse, isSuccess: divisionsLoaded } = useGetDivisions(estateId, {
        query: { enabled: Boolean(estateId) },
    })
    const divisions = estateId ? toList<DivisionDto>(divisionsResponse) : []
    // All the site's fields: AT-10 needs at least one, and the list below is cut to the division
    const { data: fieldsResponse, isSuccess: fieldsLoaded } = useGetFields(estateId, undefined, {
        query: { enabled: Boolean(estateId) },
    })
    const siteFields = estateId ? toList<FieldDto>(fieldsResponse) : []
    // AT-10
    const isSiteIncomplete = Boolean(estateId) && workTypesLoaded && divisionsLoaded && fieldsLoaded
        && (workTypes.length === 0 || divisions.length === 0 || siteFields.length === 0)

    // Workers from all sites, Active and employed on the day, with the work types they already have that day
    const workerSearch = React.useDeferredValue(search.trim())
    const { data: workersResponse, isLoading: isLoadingWorkers } =
        useGetAvailableWorkers({ search: workerSearch || undefined, date: attendanceDate })
    const workers = React.useMemo(() => toList<AttendanceWorkerDto>(workersResponse), [workersResponse])

    const tickedWorkers = [...ticked.values()]

    // Division defaults to the ticked workers' Default Division when they all share one (FSD 2.6 B.1)
    const sharedOf = (codes: (string | undefined)[]) => {
        const unique = new Set(codes)
        return unique.size === 1 ? [...unique][0] : undefined
    }
    const sharedDivisionCode = sharedOf(tickedWorkers.map(({ worker }) => worker.defaultDivisionCode))
    const autoDivisionCode = sharedDivisionCode && divisions.some((division) => division.divisionCode === sharedDivisionCode)
        ? sharedDivisionCode
        : ""
    const divisionCode = chosenDivisionCode ?? autoDivisionCode
    const fields = siteFields.filter((field) => divisionCode && field.divisionCode === divisionCode)

    // Field defaults to the workers' personal Default Field when they all share one, else the division's default
    const sharedFieldCode = sharedOf(tickedWorkers.map(({ worker }) => worker.defaultFieldCode))
    const autoFieldCode = sharedFieldCode && fields.some((field) => field.fieldCode === sharedFieldCode)
        ? sharedFieldCode
        : fields.find((field) => field.isDefault)?.fieldCode ?? ""
    const fieldCode = chosenFieldCode ?? autoFieldCode

    React.useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return
            // Escape inside an open Select closes only the Select
            if (document.activeElement?.closest("[role=listbox]")) return
            if (isConfirming) setIsConfirming(false)
            else onClose()
        }
        window.addEventListener("keydown", onKeyDown)
        return () => window.removeEventListener("keydown", onKeyDown)
    }, [onClose, isConfirming])

    // Drop ticked workers who cannot take this work type (AT-02 / AT-20)
    const keepAllowed = (rule?: SelectedWorkType) => setTicked((current) => new Map(
        [...current].filter(([, { worker }]) => !blockReason(worker, rule))))

    const changeWorkType = (value: string) => {
        setWorkType(value)
        const next = workTypes.find((item) => item.workTypeCode === value)
        if (!next?.backdateAttendance) setChosenDay("today")
        keepAllowed(next?.workTypeCode
            ? { code: next.workTypeCode, weighed: Boolean(next.weighingRequired) }
            : undefined)
        setIsConfirming(false)
    }

    const changeDay = (value: "today" | "yesterday") => {
        setChosenDay(value)
        // What is already marked differs per day, so the ticks start again
        setTicked(new Map())
        setIsConfirming(false)
    }

    const changeEstate = (value: string) => {
        setChosenEstateId(value)
        // Work types, divisions and fields belong to a site
        setWorkType("")
        setChosenDay("today")
        setChosenDivisionCode(null)
        setChosenFieldCode(null)
        setIsConfirming(false)
    }

    const toggleWorker = (worker: AttendanceWorkerDto, checked: boolean) => {
        const code = worker.employeeCode ?? ""
        setTicked((current) => {
            const next = new Map(current)
            // Category defaults to the worker's employment category; it can be changed before submit
            if (checked) next.set(code, { worker, category: worker.defaultCategory ?? "" })
            else next.delete(code)
            return next
        })
        setIsConfirming(false)
    }

    const setCategory = (code: string, category: Category) => setTicked((current) => {
        const next = new Map(current)
        const entry = next.get(code)
        if (entry) next.set(code, { ...entry, category })
        return next
    })

    const missingCategory = tickedWorkers.some(({ category }) => !category)
    const validationError =
        !estateId ? "Attendance cannot be recorded for an inactive or unassigned site."
            : isSiteIncomplete ? "Site setup is incomplete. Please contact the administrator."
                : !workType ? "Please select a Work Type."
                    : !divisionCode ? "Please select the Division."
                        : !fieldCode ? "Please select the Field."
                            : tickedWorkers.length === 0 ? "Please select at least one worker."
                                : missingCategory ? "Please select the Attendance Category."
                                    : null

    const handleSubmit = (event: React.FormEvent) => {
        event.preventDefault()
        if (validationError) {
            setShowInvalid(true)
            return
        }
        if (!isConfirming) {
            setIsConfirming(true)
            return
        }
        const count = tickedWorkers.length
        recordAttendance({
            data: {
                estateId,
                workType,
                divisionCode,
                fieldCode,
                attendanceDate,
                workers: tickedWorkers.map(({ worker, category }) => ({
                    employeeCode: worker.employeeCode,
                    attendanceCategory: category as Category,
                })),
            },
        }, {
            onSuccess: () => {
                void queryClient.invalidateQueries({ queryKey: getSearchAttendanceQueryKey().slice(0, 1) })
                void queryClient.invalidateQueries({ queryKey: getGetAvailableWorkersQueryKey().slice(0, 1) })
                onSaved?.(count)
                onClose()
            },
            onError: () => setIsConfirming(false),
        })
    }

    const estateName = (id: string) => estates.find((estate) => estate.id === id)?.name ?? id
    const showDate = (iso?: string) => iso ? format(parseISO(iso), "dd/MM/yyyy") : ""
    const today = showDate(todayIso)
    const yesterday = showDate(yesterdayIso)
    // The date itself is in the card's description
    const dayOptions: LovOption<"today" | "yesterday">[] = [
        { value: "today", label: "Today" },
        { value: "yesterday", label: "Yesterday" },
    ]

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-background/80 backdrop-blur-sm" onClick={onClose} />
            <Card className="relative z-10 flex max-h-full w-full max-w-5xl flex-col shadow-xl">
                <form onSubmit={handleSubmit} className="flex min-h-0 flex-col gap-4">
                    <CardHeader className="border-b">
                        <CardTitle>Record Attendance</CardTitle>
                        <CardDescription>
                            {day === "yesterday"
                                ? `Attendance for yesterday, ${yesterday}.`
                                : today ? `Attendance for today, ${today}.` : "Attendance for today."}
                        </CardDescription>
                        <CardAction>
                            <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close">
                                <IconX />
                            </Button>
                        </CardAction>
                    </CardHeader>

                    <CardContent className="flex min-h-0 flex-col gap-4 overflow-y-auto">
                        {showInvalid && validationError && (
                            <div className="rounded-md bg-destructive/15 p-3 text-sm font-medium text-destructive">
                                {validationError}
                            </div>
                        )}

                        <div className="grid gap-4 rounded-xl bg-muted/50 p-4 sm:grid-cols-2 lg:grid-cols-5">
                            <Field>
                                <FieldLabel htmlFor="record-attendance-site" className="text-muted-foreground">Working Site *</FieldLabel>
                                <LovSelect
                                    id="record-attendance-site"
                                    value={estateId}
                                    onValueChange={(value) => value && changeEstate(value)}
                                    options={estateOptions(estates)}
                                    placeholder="Select a site"
                                    invalid={showInvalid && (!estateId || isSiteIncomplete)}
                                />
                            </Field>
                            <Field>
                                <FieldLabel htmlFor="record-attendance-work-type" className="text-muted-foreground">Work Type *</FieldLabel>
                                <LovSelect
                                    id="record-attendance-work-type"
                                    value={workType}
                                    onValueChange={changeWorkType}
                                    options={workTypeOptions(workTypes)}
                                    placeholder={estateId ? "Select a work type" : "Select a site first"}
                                    disabled={!estateId}
                                    invalid={showInvalid && !workType}
                                />
                            </Field>
                            <Field>
                                <FieldLabel htmlFor="record-attendance-date" className="text-muted-foreground">Attendance Date *</FieldLabel>
                                {/* AT-21: the previous day only for a work type with Backdate Attendance */}
                                <LovSelect
                                    id="record-attendance-date"
                                    value={day}
                                    onValueChange={(value) => value && changeDay(value)}
                                    options={dayOptions}
                                    disabled={!canBackdate}
                                />
                            </Field>
                            <Field>
                                <FieldLabel htmlFor="record-attendance-division" className="text-muted-foreground">Division *</FieldLabel>
                                <LovSelect
                                    id="record-attendance-division"
                                    value={divisionCode}
                                    onValueChange={(value) => {
                                        setChosenDivisionCode(value)
                                        // Fields belong to a division
                                        setChosenFieldCode(null)
                                        setIsConfirming(false)
                                    }}
                                    options={divisionOptions(divisions)}
                                    placeholder={estateId ? "Select a division" : "Select a site first"}
                                    disabled={!estateId}
                                    invalid={showInvalid && !divisionCode}
                                />
                            </Field>
                            <Field>
                                <FieldLabel htmlFor="record-attendance-field" className="text-muted-foreground">Field *</FieldLabel>
                                <LovSelect
                                    id="record-attendance-field"
                                    value={fieldCode}
                                    onValueChange={(value) => {
                                        setChosenFieldCode(value)
                                        setIsConfirming(false)
                                    }}
                                    options={fieldOptions(fields)}
                                    placeholder={divisionCode ? "Select a field" : "Select a division first"}
                                    disabled={!divisionCode}
                                    invalid={showInvalid && !fieldCode}
                                />
                            </Field>
                        </div>

                        <div className="grid min-h-0 gap-4 md:grid-cols-2">
                            {/* Available workers */}
                            <div className="flex min-h-0 flex-col gap-2">
                                <p className="text-sm font-medium">Workers</p>
                                <div className="relative">
                                    <IconSearch className="absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
                                    <Input
                                        type="search"
                                        placeholder="Search by EMP No or name"
                                        aria-label="Search workers"
                                        className="pl-8"
                                        value={search}
                                        onChange={(event) => setSearch(event.target.value)}
                                    />
                                </div>
                                <ScrollArea className="h-72 rounded-lg border bg-background">
                                    {workers.map((worker) => {
                                        const code = worker.employeeCode ?? ""
                                        const isTicked = ticked.has(code)
                                        const blocked = blockReason(worker, workTypeRule)
                                        const note = blocked ?? markedNote(worker)
                                        return (
                                            <label
                                                key={code}
                                                title={blocked ?? undefined}
                                                className={`flex items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0 ${blocked
                                                    ? "cursor-not-allowed opacity-60"
                                                    : `cursor-pointer ${isTicked ? "bg-accent" : "hover:bg-muted/50"}`}`}
                                            >
                                                <Checkbox
                                                    checked={isTicked}
                                                    disabled={Boolean(blocked)}
                                                    onCheckedChange={(checked) => toggleWorker(worker, Boolean(checked))}
                                                />
                                                <span className="w-20 shrink-0 font-medium">{code}</span>
                                                <span className="min-w-0 flex-1">
                                                    <span className="block truncate">{worker.fullName}</span>
                                                    {note && (
                                                        <span className={`block truncate text-xs ${blocked ? "text-destructive" : "text-muted-foreground"}`}>
                                                            {note}
                                                        </span>
                                                    )}
                                                </span>
                                                {estateId && worker.defaultEstateId !== estateId && (
                                                    <Badge variant="outline" className="shrink-0">
                                                        {worker.defaultEstateId ? estateName(worker.defaultEstateId) : "No default site"}
                                                    </Badge>
                                                )}
                                            </label>
                                        )
                                    })}
                                    {!isLoadingWorkers && workers.length === 0 && (
                                        <div className="p-4 text-center text-sm text-muted-foreground">
                                            {workerSearch ? "No workers found." : "No active workers to mark."}
                                        </div>
                                    )}
                                </ScrollArea>
                            </div>

                            {/* Ticked workers, with a category each */}
                            <div className="flex min-h-0 flex-col gap-2">
                                <p className="text-sm font-medium">Selected ({tickedWorkers.length})</p>
                                <div className="h-78 overflow-y-auto rounded-lg border bg-background">
                                    <Table>
                                        <TableHeader className="sticky top-0 z-10 bg-muted">
                                            <TableRow>
                                                <TableHead>EMP No</TableHead>
                                                <TableHead>Name</TableHead>
                                                <TableHead className="w-36">Category *</TableHead>
                                                <TableHead className="w-10" />
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {tickedWorkers.map(({ worker, category }) => {
                                                const code = worker.employeeCode ?? ""
                                                return (
                                                    <TableRow key={code}>
                                                        <TableCell className="font-medium">{code}</TableCell>
                                                        <TableCell className="max-w-40 truncate">{worker.fullName}</TableCell>
                                                        <TableCell>
                                                            <LovSelect
                                                                size="sm"
                                                                aria-label={`Category for ${code}`}
                                                                value={category}
                                                                onValueChange={(value) => value && setCategory(code, value)}
                                                                options={categoryOptions}
                                                                invalid={showInvalid && !category}
                                                            />
                                                        </TableCell>
                                                        <TableCell>
                                                            <Button
                                                                type="button"
                                                                variant="ghost"
                                                                size="icon-sm"
                                                                aria-label={`Remove ${code}`}
                                                                onClick={() => toggleWorker(worker, false)}
                                                            >
                                                                <IconX />
                                                            </Button>
                                                        </TableCell>
                                                    </TableRow>
                                                )
                                            })}
                                            {tickedWorkers.length === 0 && (
                                                <TableRow>
                                                    <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
                                                        Tick workers on the left.
                                                    </TableCell>
                                                </TableRow>
                                            )}
                                        </TableBody>
                                    </Table>
                                </div>
                            </div>
                        </div>
                    </CardContent>

                    <CardFooter className="flex-wrap justify-end gap-2 border-t">
                        {isConfirming ? (
                            <>
                                <p className="mr-auto text-sm font-medium">
                                    Attendance cannot be changed after submission. Submit attendance for {tickedWorkers.length} workers?
                                </p>
                                <Button type="button" variant="outline" onClick={() => setIsConfirming(false)}>Back</Button>
                                <Button type="submit" disabled={isPending}>
                                    {isPending ? "Submitting..." : "Confirm"}
                                </Button>
                            </>
                        ) : (
                            <>
                                <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                                <Button type="submit" disabled={isPending}>
                                    Submit {tickedWorkers.length > 0 ? `(${tickedWorkers.length})` : ""}
                                </Button>
                            </>
                        )}
                    </CardFooter>
                </form>
            </Card>
        </div>
    )
}
