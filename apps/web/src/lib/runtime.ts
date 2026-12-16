export const isHosted = import.meta.env.MODE === "hosted"
export const pwaEnabled = isHosted && import.meta.env.PROD
