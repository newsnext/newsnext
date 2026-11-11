// Sample rows for the custom view in index.html. Replace this with real
// data logic; the view reads `observations.rows` from the data payload.
export default async function load() {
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
