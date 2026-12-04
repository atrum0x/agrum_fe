import React from "react"
import { format, isSameDay, startOfToday, subDays } from "date-fns"
import type { DateRange } from "react-day-picker"
import { IconCalendar, IconRefresh } from "@tabler/icons-react"
import { useQueryClient } from "@tanstack/react-query"
import { PageTitle } from "@/components/page-title"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Field, FieldLabel } from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { LovSelect } from "@/components/lov-select"
import { useAuth } from "@/context/AuthContext"
import { useCalendarFormatters } from "@/i18n/use-calendar-formatters"
import { divisionOptions, estateOptions } from "@/lib/lov-options"
import { notifyInfo, notifySuccess } from "@/lib/notify"
import {
    blankToUndefined,
    formatDate,
    formatDateTime,
    formatKg,
    formatVariance,
    toList,
    unwrap,
} from "@/lib/weight-format"
import { useGetAllEstates } from "@/api/generated/endpoints/estate-controller/estate-controller"
import { useGetDivisions } from "@/api/generated/endpoints/division-controller/division-controller"
import {
    getSearchDailyWeightSummaryQueryKey,
    useRecalculateDailyWeightSummary,
} from "@/api/generated/endpoints/daily-weight-summary-controller/daily-weight-summary-controller"
import {
    getSearchDivisionDailyTotalsQueryKey,
    useSearchDivisionDailyTotals,
} from "@/api/generated/endpoints/division-daily-total-controller/division-daily-total-controller"
import type { DivisionDailyTotalResultDto, DivisionDto, Estate } from "@/api/generated/models"

type Filters = { estateId: string; divisionCode: string }

const emptyFilters: Filters = { estateId: "", divisionCode: "" }

const formatRange = (range: DateRange) => {
    if (!range.from) return ""
    if (!range.to || isSameDay(range.from, range.to)) return format(range.from, "dd/MM/yyyy")
    return `${format(range.from, "dd/MM/yyyy")} – ${format(range.to, "dd/MM/yyyy")}`
}

/**
 * Division Daily Total (FSD v2.8 section 2.10, CR-02): the weight picked in each division each day, with the
 * division's variance applied to that total. Saved by the 10 pm run; read-only. Pickers have no access.
 */
export const DivisionDailyTotal = () => {
    const calendarFormatters = useCalendarFormatters()
    const queryClient = useQueryClient()
    // Buttons are shown only for granted endpoints; the backend still checks
    const { can } = useAuth()
    const [isSidebarOpen, setIsSidebarOpen] = React.useState(false)
    const today = React.useMemo(() => startOfToday(), [])
    // DD-01: Date From / To are mandatory; yesterday by default, since today is only final after 10 pm
    const yesterday = React.useMemo(() => subDays(today, 1), [today])
    const [range, setRange] = React.useState<DateRange>({ from: yesterday, to: yesterday })
    const [month, setMonth] = React.useState<Date>(yesterday)
    const [draftFilters, setDraftFilters] = React.useState<Filters>(emptyFilters)
    const [filters, setFilters] = React.useState<Filters>(emptyFilters)
    const recalculate = useRecalculateDailyWeightSummary()

    const { data: estatesResponse } = useGetAllEstates()
    const estates = React.useMemo(() => toList<Estate>(estatesResponse), [estatesResponse])
    const filterEstateId = draftFilters.estateId
    const { data: divisionsResponse } = useGetDivisions(filterEstateId, {
        query: { enabled: Boolean(filterEstateId) },
    })
    const divisions = filterEstateId ? toList<DivisionDto>(divisionsResponse) : []

    const { data: response, isLoading } = useSearchDivisionDailyTotals({
        dateFrom: format(range.from ?? yesterday, "yyyy-MM-dd"),
        dateTo: format(range.to ?? range.from ?? yesterday, "yyyy-MM-dd"),
        estateId: blankToUndefined(filters.estateId),
        divisionCode: blankToUndefined(filters.divisionCode),
    })
    const result = unwrap<DivisionDailyTotalResultDto>(response)
    const rows = result?.rows ?? []

    const setDraft = (key: keyof Filters, value: string) => setDraftFilters((current) => ({
        ...current,
        [key]: value,
        // Divisions belong to a site
        ...(key === "estateId" && value !== current.estateId ? { divisionCode: "" } : {}),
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
        selectRange({ from: yesterday, to: yesterday })
    }

    // The same run writes the Daily Weight Summary and the division totals
    const recalculateNow = () => {
        recalculate.mutate(undefined, {
            onSuccess: (dates) => {
                const count = toList<string>(dates).length
                if (count) notifySuccess(`Recalculated ${count} date${count === 1 ? "" : "s"}.`)
                else notifyInfo("A recalculation is already running. Try again in a moment.")
                void queryClient.invalidateQueries({ queryKey: getSearchDivisionDailyTotalsQueryKey().slice(0, 1) })
                void queryClient.invalidateQueries({ queryKey: getSearchDailyWeightSummaryQueryKey().slice(0, 1) })
            },
        })
    }

    const isYesterday = range.from && isSameDay(range.from, yesterday) && (!range.to || isSameDay(range.to, yesterday))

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
                        {!isYesterday && (
                            <Button variant="ghost" size="sm" onClick={() => selectRange({ from: yesterday, to: yesterday })}>
                                Yesterday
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
                            <FieldLabel htmlFor="division-total-filter-site" className="text-muted-foreground">Site</FieldLabel>
                            <LovSelect
                                id="division-total-filter-site"
                                value={draftFilters.estateId}
                                onValueChange={(value) => setDraft("estateId", value)}
                                options={estateOptions(estates)}
                                clearLabel="All sites"
                            />
                        </Field>
                        <Field>
                            <FieldLabel htmlFor="division-total-filter-division" className="text-muted-foreground">Division</FieldLabel>
                            <LovSelect
                                id="division-total-filter-division"
                                value={draftFilters.divisionCode}
                                onValueChange={(value) => setDraft("divisionCode", value)}
                                options={divisionOptions(divisions)}
                                clearLabel={filterEstateId ? "All divisions" : "Select a site first"}
                                disabled={!filterEstateId}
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
                    <div>
                        <p className="text-sm text-muted-foreground">
                            {rows.length} row{rows.length === 1 ? "" : "s"} · {formatRange(range)}
                        </p>
                        <p className="text-sm text-muted-foreground">
                            Last updated: {result?.lastCalculatedAt ? formatDateTime(result.lastCalculatedAt) : "not calculated yet"}
                            {" "}· Calculated every day at 10:00 pm
                        </p>
                    </div>
                    {can("POST:/api/daily-weight-summary/recalculate") && (
                        <Button variant="outline" size="lg" disabled={recalculate.isPending} onClick={recalculateNow}>
                            <IconRefresh />
                            {recalculate.isPending ? "Recalculating..." : "Recalculate Now"}
                        </Button>
                    )}
                </div>

                <div className="px-4 pt-2 lg:px-6">
                    <div className="relative overflow-x-auto rounded-lg border bg-background">
                        <Table>
                            <TableHeader className="sticky top-0 z-10 bg-muted">
                                <TableRow>
                                    <TableHead>Date</TableHead>
                                    <TableHead>Site</TableHead>
                                    <TableHead>Division</TableHead>
                                    <TableHead className="text-right">No. of Pluckers</TableHead>
                                    <TableHead className="text-right">No. of Transactions</TableHead>
                                    <TableHead className="text-right">Total Weight (kg)</TableHead>
                                    <TableHead className="text-right">Division Variance (%)</TableHead>
                                    <TableHead className="text-right">Variance (kg)</TableHead>
                                    <TableHead className="text-right">Total After Variance (kg)</TableHead>
                                    <TableHead>Last Updated</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {rows.map((row) => (
                                    <TableRow key={`${row.summaryDate}-${row.estateId}-${row.divisionCode}`}>
                                        <TableCell className="whitespace-nowrap">{formatDate(row.summaryDate)}</TableCell>
                                        <TableCell className="whitespace-nowrap">{row.estateName || row.estateId}</TableCell>
                                        <TableCell className="whitespace-nowrap">
                                            {row.divisionCode}{row.divisionDescription ? ` – ${row.divisionDescription}` : ""}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">{row.workerCount}</TableCell>
                                        <TableCell className="text-right tabular-nums">{row.transactionCount}</TableCell>
                                        <TableCell className="text-right tabular-nums">{formatKg(row.totalWeightKg)}</TableCell>
                                        <TableCell className="text-right tabular-nums">{formatVariance(row.variancePercent)}</TableCell>
                                        <TableCell className="text-right tabular-nums">{formatVariance(row.varianceKg)}</TableCell>
                                        <TableCell className="text-right font-medium tabular-nums">{formatKg(row.totalAfterVarianceKg)}</TableCell>
                                        <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateTime(row.calculatedAt)}</TableCell>
                                    </TableRow>
                                ))}
                                {rows.length === 0 && (
                                    <TableRow>
                                        <TableCell colSpan={10} className="h-24 text-center text-muted-foreground">
                                            {isLoading ? "Loading..." : `No division totals for ${formatRange(range)}.`}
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
