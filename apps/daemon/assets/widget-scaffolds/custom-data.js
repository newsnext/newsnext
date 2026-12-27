// Sample rows for the custom view in view.js. Replace this with real
// data logic; the view reads `observations.rows` from the data payload.
export async function load() {
  return {
    observations: {
      rows: [
        { label: "Technology", value: 84 },
        { label: "Science", value: 62 },
        { label: "Design", value: 48 },
      ],
    },
  }
}
