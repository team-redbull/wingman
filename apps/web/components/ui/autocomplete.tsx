"use client"

import * as React from "react"
import { Autocomplete as AutocompletePrimitive } from "@base-ui/react/autocomplete"

import { itemClassName, popupClassName } from "@/components/ui/combobox"

/** One suggestion of an `Autocomplete`: what it fills in, and a muted second line. */
export interface Suggestion {
  value: string
  description?: string
}

interface AutocompleteProps extends Omit<React.ComponentProps<"input">, "value" | "defaultValue" | "onChange"> {
  value: string
  onValueChange: (value: string) => void
  suggestions: readonly Suggestion[]
}

/**
 * A text input with suggestions: free text first, the suggestions that match
 * what is typed listed under it (the input's click, ArrowDown or typing opens
 * them). Choosing one fills it in; anything else may be typed. For a
 * choice among known values only, use `Combobox`.
 */
function Autocomplete({ value, onValueChange, suggestions, ...inputProps }: AutocompleteProps) {
  return (
    <AutocompletePrimitive.Root
      items={suggestions}
      value={value}
      onValueChange={(next) => onValueChange(next)}
      itemToStringValue={(suggestion: Suggestion) => suggestion.value}
      openOnInputClick
    >
      <AutocompletePrimitive.Input {...inputProps} />
      <AutocompletePrimitive.Portal>
        <AutocompletePrimitive.Positioner side="bottom" align="start" sideOffset={4} className="isolate z-50">
          <AutocompletePrimitive.Popup data-slot="autocomplete-content" className={popupClassName}>
            <AutocompletePrimitive.List className="min-h-0 scroll-py-1 overflow-y-auto p-1 empty:hidden">
              {(suggestion: Suggestion) => (
                <AutocompletePrimitive.Item key={suggestion.value} value={suggestion} className={itemClassName}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono wrap-anywhere">{suggestion.value}</span>
                    {suggestion.description && (
                      <span className="mt-0.5 block text-xs wrap-anywhere text-muted-foreground">{suggestion.description}</span>
                    )}
                  </span>
                </AutocompletePrimitive.Item>
              )}
            </AutocompletePrimitive.List>
          </AutocompletePrimitive.Popup>
        </AutocompletePrimitive.Positioner>
      </AutocompletePrimitive.Portal>
    </AutocompletePrimitive.Root>
  )
}

export { Autocomplete }
