export default {
  fetch(_request, env) {
    return new Response(null, {
      status: 404,
      headers: { "X-Worker-Version": env.CF_VERSION_METADATA.id },
    });
  },
};
