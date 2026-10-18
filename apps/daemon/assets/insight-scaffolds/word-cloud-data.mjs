// Sample rows for the word-cloud preset. Replace this with real data logic;
// the view reads row `label`/`value` fields from the `observations` query.
export default async function load() {
  return {
    observations: {
      rows: [
        { label: "Research", value: 42 },
        { label: "Products", value: 28 },
        { label: "Design", value: 17 },
      ],
    },
  }
}
