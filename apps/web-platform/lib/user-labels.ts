export type EndUserStatusTone = "destructive" | "info" | "success";

export const getEndUserStatusTone = (status: string): EndUserStatusTone => {
  switch (status) {
    case "active": {
      return "success";
    }

    case "suspended": {
      return "destructive";
    }

    default: {
      return "info";
    }
  }
};
