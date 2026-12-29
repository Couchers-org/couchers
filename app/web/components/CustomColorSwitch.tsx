import { Switch, SwitchProps } from "@mui/material";

import CircularProgress from "./CircularProgress";

interface CustomSwitchProps extends SwitchProps {
  status?: string;
  isLoading?: boolean;
}

export default function CustomColorSwitch({ status, isLoading, disabled, ...props }: CustomSwitchProps) {
  const busy = isLoading || status === "loading";
  if (!busy) return <Switch {...props} disabled={disabled} />;
  const spinner = <CircularProgress size={props.size === "small" ? 14 : 18} color="inherit" />;
  return <Switch {...props} disabled icon={spinner} checkedIcon={spinner} />;
}
