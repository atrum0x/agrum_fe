import React from "react"
import { keepPreviousData } from "@tanstack/react-query"
import { format, isSameDay, startOfToday } from "date-fns"
import type { DateRange } from "react-day-picker"
import { IconCalendar, IconCalendarEvent, IconChevronDown, IconHistory, IconLayoutColumns } from "@tabler/icons-react"
import { PageTitle } from "@/components/page-title"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { Calendar } from "@/components/ui/calendar"
import { Checkbox } from "@/components/ui/checkbox"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Field, FieldLabel } from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { LovSelect } from "@/components/lov-select"
import { MissingAccessHint } from "@/components/missing-access-hint"
import { SearchAutocomplete, type AutocompleteOption } from "@/components/search-autocomplete"
import { ChangeSundryDayCard, SundryHistoryCard } from "@/components/sundry-record-cards"
import { DayClassificationBadge } from "@/components/weight-badges"
import { useAuth } from "@/context/AuthContext"
import { useCalendarFormatters } from "@/i18n/use-calendar-formatters"
import { toAutocompleteOptions } from "@/lib/filter-options"
import { divisionOptions, estateOptions, workTypeOptions } from "@/lib/lov-options"
import { notifySuccess } from "@/lib/notify"
import {
    blankToUndefined,
    categoryLabels,
    dayClassificationLabels,
    formatDate,
    formatDateTime,
    optionsOf,
    toList,
    type DayClassification,
} from "@/lib/weight-format"
import { useGetAllEstates } from "@/api/generated/endpoints/estate-controller/estate-controller"
import { useGetDivisions } from "@/api/generated/endpoints/division-controller/division-controller"
import { useGetWorkTypes } from "@/api/generated/endpoints/work-type-controller/work-type-controller"
import {
    useGetSundryWorkerOptions,
    useSearchSundryRecords,
} from "@/api/generated/endpoints/sundry-record-controller/sundry-record-controller"
import type { DivisionDto, Estate, SundryRecordDto, WorkTypeDto } from "@/api/generated/models"

type Filters = {
    employeeCode: string
    estateId: string
    divisionCode: string
    workType: string
    dayType: DayClassification | ""
}

const emptyFilters: Filters = { employeeCode: "", estateId: "", divisionCode: "", workType: "", dayType: "" }

// Pinned cells need an opaque background so scrolled cells don't show through (see Attendance)
const stickyCell = "bg-background transition-colors "
    + "[tr:hover>&]:bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))] "
    + "[tr[data-state=selected]>&]:bg-[color-mix(in_oklab,var(--muted)_100%,var(--background))]"

const formatRange = (range: DateRange) => {
    if (!range.from) return ""
    if (!range.to || isSameDay(range.from, range.to)) return format(range.from, "dd/MM/yyyy")
    return `${format(range.from, "dd/MM/yyyy")} – ${format(range.to, "dd/MM/yyyy")}`
}

const orDash = (value?: string) => value || "—"

type Column = { id: string; label: string; className?: string; cell: (row: SundryRecordDto) => React.ReactNode }

// Every column after the pinned EMP No (FSD v2.8 2.11 B.2); each can be hidden with Customize Columns
const columns: Column[] = [
    { id: "attendanceDate", label: "Attendance Date", className: "whitespace-nowrap", cell: (row) => formatDate(row.attendanceDate) },
    // Differs from the Attendance Date for backdated attendance (CR-07)
    { id: "recordedAt", label: "Recorded Date / Time", className: "whitespace-nowrap", cell: (row) => formatDateTime(row.recordedAt) },
    { id: "employeeName", label: "Worker Name", className: "whitespace-nowrap", cell: (row) => row.employeeName },
    {
        id: "attendanceCategory", label: "Attendance Category",
        cell: (row) => row.attendanceCategory && <Badge variant="outline">{categoryLabels[row.attendanceCategory]}</Badge>,
    },
    { id: "site", label: "Site", className: "whitespace-nowrap", cell: (row) => row.estateName || row.estateId },
    { id: "division", label: "Division", className: "whitespace-nowrap", cell: (row) => row.divisionDescription || row.divisionCode },
    { id: "field", label: "Field", className: "whitespace-nowrap", cell: (row) => row.fieldDescription || row.fieldCode },
    { id: "workType", label: "Work Type", className: "whitespace-nowrap", cell: (row) => row.workTypeName || row.workType },
    { id: "dayType", label: "Day", cell: (row) => <DayClassificationBadge value={row.dayType} /> },
    { id: "recordedBy", label: "Recorded By", cell: (row) => orDash(row.recordedBy) },
    {
        id: "changed", label: "Day Changed By / At", className: "whitespace-nowrap",
        cell: (row) => row.changedBy ? `${row.changedBy} · ${formatDateTime(row.changedAt)}` : "—",
    },
    { id: "changeReason", label: "Change Reason", className: "max-w-64 truncate", cell: (row) => <span title={row.changeReason}>{orDash(row.changeReason)}</span> },
]

const COLUMNS_STORAGE_KEY = "agrum.sundryRecords.hiddenColumns"

// The hidden columns are remembered per browser; storage can be blocked, so fail quietly
const readHiddenColumns = (): string[] => {
    try {
        const saved = JSON.parse(localStorage.getItem(COLUMNS_STORAGE_KEY) ?? "[]")
        return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []
    } catch {
        return []
    }
}

const saveHiddenColumns = (hidden: string[]) => {
    try {
        localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(hidden))
    } catch {
        // not remembered
    }
}

/**
 * Sundry Records (FSD v2.8 section 2.11, CR-04): one record for every attendance whose work type is not weighed,
 * Full Day unless an authorized user changed it with Change Day.
 */
export const SundryRecords = () => {
    const calendarFormatters = useCalendarFormatters()
    // Buttons are shown only for granted endpoints; the backend still checks
    const { can } = useAuth()
    const [isSidebarOpen, setIsSidebarOpen] = React.useState(false)
    const today = React.useMemo(() => startOfToday(), [])
    // SR-01: Date From / To are mandatory and default to today
    const [range, setRange] = React.useState<DateRange>({ from: today, to: today })
    const [month, setMonth] = React.useState<Date>(today)
    const [draftFilters, setDraftFilters] = React.useState<Filters>(emptyFilters)
    const [filters, setFilters] = React.useState<Filters>(emptyFilters)
    const [selectedId, setSelectedId] = React.useState<number | null>(null)
    const [dialog, setDialog] = React.useState<"changeDay" | "history" | null>(null)
    const closeDialog = React.useCallback(() => setDialog(null), [])
    const [hiddenColumns, setHiddenColumns] = React.useState<string[]>(readHiddenColumns)
    const visibleColumns = columns.filter((column) => !hiddenColumns.includes(column.id))
    const toggleColumn = (id: string, visible: boolean) => setHiddenColumns((current) => {
        const next = visible ? current.filter((hidden) => hidden !== id) : [...current, id]
        saveHiddenColumns(next)
        return next
    })

    const { data: estatesResponse } = useGetAllEstates()
    const estates = React.useMemo(() => toList<Estate>(estatesResponse), [estatesResponse])
    const filterEstateId = draftFilters.estateId
    const { data: divisionsResponse } = useGetDivisions(filterEstateId, {
        query: { enabled: Boolean(filterEstateId) },
    })
    const divisions = filterEstateId ? toList<DivisionDto>(divisionsResponse) : []
    const { data: workTypesResponse } = useGetWorkTypes(filterEstateId, {
        query: { enabled: Boolean(filterEstateId) },
    })
    // Only sundry work: work types that are not weighed (B.1)
    const workTypes = filterEstateId
        ? toList<WorkTypeDto>(workTypesResponse).filter((workType) => !workType.weighingRequired)
        : []
    const workerSearch = React.useDeferredValue(draftFilters.employeeCode.trim())
    const { data: workersResponse, isFetching: workersFetching } = useGetSundryWorkerOptions({ search: workerSearch || undefined }, {
        query: { enabled: can("GET:/api/sundry-records/filter-options/workers"), placeholderData: keepPreviousData },
    })
    const workersLoading = workersFetching || workerSearch !== draftFilters.employeeCode.trim()
    const workerOptions = React.useMemo<AutocompleteOption[]>(
        () => toAutocompleteOptions(workersResponse),
        [workersResponse])

    const { data: response, isLoading } = useSearchSundryRecords({
        dateFrom: format(range.from ?? today, "yyyy-MM-dd"),
        dateTo: format(range.to ?? range.from ?? today, "yyyy-MM-dd"),
        employeeCode: blankToUndefined(filters.employeeCode),
        estateId: blankToUndefined(filters.estateId),
        divisionCode: blankToUndefined(filters.divisionCode),
        workType: blankToUndefined(filters.workType),
        dayType: filters.dayType || undefined,
    })
    const rows = React.useMemo(() => toList<SundryRecordDto>(response), [response])
    // Selection is dropped when the row is no longer listed
    const selected = rows.find((row) => row.sundryId === selectedId)

    const setDraft = <K extends keyof Filters>(key: K, value: Filters[K]) => setDraftFilters((current) => ({
        ...current,
        [key]: value,
        // Divisions and work types belong to a site
        ...(key === "estateId" && value !== current.estateId ? { divisionCode: "", workType: "" } : {}),
    }))

    const selectRange = (next: DateRange) => {
        setRange(next)
        if (next.from) setMonth(next.from)
    }

    const search = () => {
        setFilters(draftFilters)
        setIsSidebarOpen(false)
    }

    const clear = () => {
        setDraftFilters(emptyFilters)
        setFilters(emptyFilters)
        selectRange({ from: today, to: today })
    }

    const isToday = range.from && isSameDay(range.from, today) && (!range.to || isSameDay(range.to, today))

    return (
        <div className="flex h-full w-full overflow-hidden">
            {isSidebarOpen && (
                <div
                    className="absolute inset-0 z-20 bg-background/80 backdrop-blur-sm lg:hidden"
                    onClick={() => setIsSidebarOpen(false)}
                />
            )}

            <aside className={`
                            absolute inset-y-0 left-0 z-30 flex h-full w-64 shrink-0 flex-col border-r bg-background
                            transition-transform duration-300 ease-in-out
                            lg:static lg:translate-x-0
                            ${isSidebarOpen ? "translate-x-0 shadow-xl" : "-translate-x-full"}
                        `}>
                <div className="border-b p-2">
                    <Calendar
                        mode="range"
                        required
                        selected={range}
                        onSelect={selectRange}
                        month={month}
                        onMonthChange={setMonth}
                        formatters={calendarFormatters}
                        disabled={{ after: today }}
                        className="mx-auto bg-transparent p-0 [--cell-size:--spacing(8)] [&_button:not(:focus-visible)]:ring-0"
                    />
                    <div className="mt-1 flex items-center justify-between gap-2 px-1">
                        <p className="truncate text-sm text-muted-foreground">{formatRange(range)}</p>
                        {!isToday && (
                            <Button variant="ghost" size="sm" onClick={() => selectRange({ from: today, to: today })}>
                                Today
                            </Button>
                        )}
                    </div>
                </div>

                <ScrollArea className="flex-1 overflow-y-auto">
                    <form
                        className="flex flex-col gap-4 p-4"
                        onSubmit={(event) => {
                            event.preventDefault()
                            search()
                        }}
                    >
                        <p className="text-sm font-medium">Filters</p>
                        <Field>
                            <FieldLabel htmlFor="sundry-filter-employee" className="text-muted-foreground">Worker EMP No</FieldLabel>
                            <SearchAutocomplete
                                id="sundry-filter-employee"
                                placeholder="EMP No"
                                value={draftFilters.employeeCode}
                                onValueChange={(value) => setDraft("employeeCode", value)}
                                options={workerOptions}
                                loading={workersLoading}
                            />
                            <MissingAccessHint feature="Suggestions" grant="GET:/api/sundry-records/filter-options/workers" />
                        </Field>
                        <Field>
                            <FieldLabel htmlFor="sundry-filter-site" className="text-muted-foreground">Site</FieldLabel>
                            <LovSelect
                                id="sundry-filter-site"
                                value={draftFilters.estateId}
                                onValueChange={(value) => setDraft("estateId", value)}
                                options={estateOptions(estates)}
                                clearLabel="All sites"
                            />
                        </Field>
                        <Field>
                            <FieldLabel htmlFor="sundry-filter-division" className="text-muted-foreground">Division</FieldLabel>
                            <LovSelect
                                id="sundry-filter-division"
                                value={draftFilters.divisionCode}
                                onValueChange={(value) => setDraft("divisionCode", value)}
                                options={divisionOptions(divisions)}
                                clearLabel={filterEstateId ? "All divisions" : "Select a site first"}
                                disabled={!filterEstateId}
                            />
                        </Field>
                        <Field>
                            <FieldLabel htmlFor="sundry-filter-work-type" className="text-muted-foreground">Work Type</FieldLabel>
                            <LovSelect
                                id="sundry-filter-work-type"
                                value={draftFilters.workType}
                                onValueChange={(value) => setDraft("workType", value)}
                                options={workTypeOptions(workTypes)}
                                clearLabel={filterEstateId ? "All work types" : "Select a site first"}
                                disabled={!filterEstateId}
                            />
                        </Field>
                        <Field>
                            <FieldLabel htmlFor="sundry-filter-day" className="text-muted-foreground">Day</FieldLabel>
                            <LovSelect
                                id="sundry-filter-day"
                                value={draftFilters.dayType}
                                onValueChange={(value) => setDraft("dayType", value)}
                                options={optionsOf(dayClassificationLabels)}
                                clearLabel="Any day"
                            />
                        </Field>
                        <div className="flex gap-2">
                            <Button type="submit" className="flex-1">Search</Button>
                            <Button type="button" variant="outline" className="flex-1" onClick={clear}>Clear</Button>
                        </div>
                    </form>
                </ScrollArea>
            </aside>

            <main className="flex-1 overflow-y-auto bg-background p-4 lg:p-6">
                <PageTitle />
                {/* MOBILE TOGGLE BUTTON (Hidden on Desktop) */}
                <div className="mb-6 flex lg:hidden">
                    <Button
                        variant="outline"
                        className="w-full flex items-center justify-start gap-2 text-muted-foreground"
                        onClick={() => setIsSidebarOpen(true)}
                    >
                        <IconCalendar className="h-4 w-4" />
                        <span>{formatRange(range)} · Filters</span>
                    </Button>
                </div>

                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-4 lg:px-6">
                    <ButtonGroup>
                        {can("POST:/api/sundry-records/{sundryId}/change-day") && (
                            <Button variant="outline" size="lg" disabled={!selected} onClick={() => setDialog("changeDay")}>
                                <IconCalendarEvent />
                                Change Day
                            </Button>
                        )}
                        {can("GET:/api/sundry-records/{sundryId}/history") && (
                            <Button variant="outline" size="lg" disabled={!selected} onClick={() => setDialog("history")}>
                                <IconHistory />
                                View History
                            </Button>
                        )}
                    </ButtonGroup>
                    <div className="flex flex-wrap items-center gap-3">
                        <p className="text-sm text-muted-foreground">
                            {rows.length} record{rows.length === 1 ? "" : "s"} · {formatRange(range)}
                        </p>
                        <DropdownMenu>
                            <DropdownMenuTrigger className="flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted">
                                <IconLayoutColumns />
                                <span className="hidden lg:inline">Customize Columns</span>
                                <span className="lg:hidden">Columns</span>
                                <IconChevronDown />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-64">
                                {columns.map((column) => (
                                    <DropdownMenuCheckboxItem
                                        key={column.id}
                                        checked={!hiddenColumns.includes(column.id)}
                                        onCheckedChange={(value) => toggleColumn(column.id, Boolean(value))}
                                    >
                                        {column.label}
                                    </DropdownMenuCheckboxItem>
                                ))}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                </div>

                {dialog === "changeDay" && selected && (
                    // A fresh card for each record
                    <ChangeSundryDayCard key={selected.sundryId} record={selected} onClose={closeDialog} onSaved={notifySuccess} />
                )}
                {dialog === "history" && selected && (
                    <SundryHistoryCard key={selected.sundryId} record={selected} onClose={closeDialog} />
                )}

                <div className="px-4 pt-2 lg:px-6">
                    <div className="relative overflow-x-auto rounded-lg border bg-background">
                        <Table>
                            <TableHeader className="sticky top-0 z-10 bg-muted">
                                <TableRow>
                                    {/* Checkbox and EMP No stay fixed while the wide table scrolls; one row at a time */}
                                    <TableHead className="sticky left-0 z-20 w-10 min-w-10 bg-muted">
                                        <span className="sr-only">Select</span>
                                    </TableHead>
                                    <TableHead className="sticky left-10 z-20 bg-muted">EMP No</TableHead>
                                    {visibleColumns.map((column) => (
                                        <TableHead key={column.id}>{column.label}</TableHead>
                                    ))}
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {rows.map((row) => {
                                    const id = row.sundryId!
                                    const isSelected = id === selectedId
                                    return (
                                        <TableRow
                                            key={id}
                                            data-state={isSelected ? "selected" : undefined}
                                            className="cursor-pointer"
                                            onClick={() => setSelectedId(isSelected ? null : id)}
                                        >
                                            <TableCell className={`sticky left-0 ${stickyCell}`} onClick={(event) => event.stopPropagation()}>
                                                <Checkbox
                                                    checked={isSelected}
                                                    onCheckedChange={(checked) => setSelectedId(checked ? id : null)}
                                                    aria-label={`Select ${row.employeeCode} on ${formatDate(row.attendanceDate)}`}
                                                />
                                            </TableCell>
                                            <TableCell className={`sticky left-10 font-medium ${stickyCell}`}>{row.employeeCode}</TableCell>
                                            {visibleColumns.map((column) => (
                                                <TableCell key={column.id} className={column.className}>{column.cell(row)}</TableCell>
                                            ))}
                                        </TableRow>
                                    )
                                })}
                                {rows.length === 0 && (
                                    <TableRow>
                                        <TableCell colSpan={visibleColumns.length + 2} className="h-24 text-center text-muted-foreground">
                                            {isLoading ? "Loading..." : `No sundry records for ${formatRange(range)}.`}
                                        </TableCell>
                                    </TableRow>
                                )}
                            </TableBody>
                        </Table>
                    </div>
                </div>
            </main>
        </div>
    )
}
