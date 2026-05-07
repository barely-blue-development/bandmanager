"use client"

import * as React from "react"
import { DayPicker, getDefaultClassNames } from "react-day-picker"
import "react-day-picker/style.css"

import { cn } from "@/lib/utils"

export type CalendarProps = React.ComponentProps<typeof DayPicker>

function Calendar({
    className,
    classNames,
    showOutsideDays = true,
    ...props
}: CalendarProps) {
    const defaultClassNames = getDefaultClassNames()

    return (
        <DayPicker
            showOutsideDays={showOutsideDays}
            className={cn("p-3", className)}
            classNames={{
                today: "border border-accent rounded-md",
                selected:
                    "bg-primary text-primary-foreground rounded-md",
                root: `${defaultClassNames.root}`,
                chevron: `${defaultClassNames.chevron} fill-primary`,
                day_button: `${defaultClassNames.day_button}`,
                outside:
                    "text-muted-foreground opacity-50",
                disabled: "text-muted-foreground opacity-50",
                hidden: "invisible",
                range_end: "day-range-end",
                range_middle:
                    "aria-selected:bg-accent aria-selected:text-accent-foreground",
                ...classNames,
            }}
            {...props}
        />
    )
}
Calendar.displayName = "Calendar"

export { Calendar }
