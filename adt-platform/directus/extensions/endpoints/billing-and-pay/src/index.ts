import {
  createReservation,
  type ReservationInput,
} from "./billing-service.js";

export * from "./billing-service.js";

interface HttpRequestLike {
  body: Record<string, unknown>;
}

interface HttpResponseLike {
  status: (code: number) => HttpResponseLike;
  json: (payload: unknown) => void;
}

interface RouterLike {
  post: (path: string, handler: (req: HttpRequestLike, res: HttpResponseLike) => Promise<void> | void) => void;
}

export default function registerBillingEndpoints(router: RouterLike): void {
  router.post("/v1/reservations", (req, res) => {
    try {
      const rec = createReservation(req.body as unknown as ReservationInput);
      res.status(201).json(rec);
    } catch (err) {
      res.status(422).json({
        type: "https://adt.zhongshengxiang.cn/problems/reservation-invalid",
        title: "Reservation Validation Failed",
        status: 422,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
