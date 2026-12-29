import { FormControl, InputLabel, MenuItem, Select as MuiSelect, SelectChangeEvent, SelectProps } from "@mui/material";
import React, { forwardRef } from "react";

const Select = forwardRef(function Select<T extends Record<string | number, string>>(
  {
    id,
    className,
    native = false,
    optionLabelMap,
    label,
    variant = "outlined",
    options,
    onChange,
    ...otherProps
  }: Omit<SelectProps, "children"> & {
    id: string;
    options: Extract<keyof T, string | number>[];
    value?: T extends undefined ? string | number | number[] : keyof T | Array<keyof T>;

    optionLabelMap: T;
    onChange?: (event: SelectChangeEvent<T>) => void;
  },
  ref: React.Ref<HTMLSelectElement>,
) {
  const OptionComponent: React.ElementType = native ? "option" : MenuItem;

  return (
    <FormControl variant={variant} className={className} margin="normal" sx={{ display: "block" }}>
      {label && (
        <InputLabel id={`${id}-label`} htmlFor={native ? id : undefined}>
          {label}
        </InputLabel>
      )}
      <MuiSelect
        id={id}
        inputRef={ref}
        variant={variant}
        native={native}
        labelId={`${id}-label`}
        label={label}
        onChange={onChange}
        {...otherProps}
        name={otherProps.name ?? id}
      >
        {options.map((option) => (
          <OptionComponent value={option} key={option}>
            {optionLabelMap[option]}
          </OptionComponent>
        ))}
      </MuiSelect>
    </FormControl>
  );
});

export default Select;
