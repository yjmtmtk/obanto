import worker, { ObantoWorkspace as Real } from "../../src/hosts/cloudflare.ts";

/** The Worker as it is, and it tells how often it looked up when it has to wake next. With /fail the next alarm cannot be set. */
export class ObantoWorkspace extends Real {
  private looks = 0;
  private fail = false;
  constructor(ctx: DurableObjectState, env: ConstructorParameters<typeof Real>[1]) {
    super(ctx, env);
    const { storage } = ctx;
    const get = storage.getAlarm.bind(storage);
    Object.defineProperty(storage, "getAlarm", { value: async () => {
      this.looks++;
      if (!this.fail) return get();
      this.fail = false;
      throw new Error("no alarm just now");
    } });
  }
  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/looks") return Response.json({ looks: this.looks, alarm: await this.ctx.storage.getAlarm().finally(() => this.looks--) });
    if (pathname === "/fail") return (this.fail = true), Response.json({});
    return super.fetch(request);
  }
}
export default worker;
