// FSD v2.8 CR-06: the day norm decides Full / Half Day; the other two work out the overweight.
// The weight variance moved to each division (CR-02).
export const NORM_LABELS = {
    dayFullNormKg: "Full-Day Norm – Day Calculation (kg)",
    owFullNormKg: "Full-Day Norm – Overweight Calculation (kg)",
    owHalfNormKg: "Half-Day Norm – Overweight Calculation (kg)",
} as const
