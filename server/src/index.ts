import express, { Request, Response } from "express";

const app = express();
const port = Number(process.env.PORT) || 3000;

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

app.listen(port, () => {
  console.log(`Aurisors Street API listening on port ${port}`);
});

export default app;
