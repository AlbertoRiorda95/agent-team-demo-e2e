# ROS2 (ros2-publisher)

Requirements: VR-19, VR-20 ([README](README.md#traceability)). Source:
`project.md` > Core flows 4, Integrations (ROS2), `docs/design/ros2-publishing.md`,
`services/ros2-publisher/README.md`. Shortcuts: [setup.md](setup.md#shortcuts-used-by-the-other-chapters).

### ros2#1 Without a ROS2 network the publisher stays up, degraded
With the default `.env` (`ROS_DOMAIN_ID` empty), after a launch:
```sh
docker compose ps ros2-publisher --format '{{.State}}'
curl -s "$CTL/api/services" | jq -r '.services[] | select(.name=="ros2-publisher") | "\(.state) \(.detail)"'
```
Expected: `running`; `degraded no ROS2 network configured`.

### ros2#2 With a ROS2 domain the trajectory is on `/trajectory`
Set the domain through the config (control-web server, [control.md](control.md)):
```sh
curl -s -X PUT "$CTL/api/config/ros2-publisher" -H 'content-type: application/json' \
  -d '{"values":{"domain_id":0,"static_peers":[],"trajectory_topic":"/trajectory"}}' -w '\n%{http_code}\n'
sleep 6
curl -s "$CTL/api/services" | jq -r '.services[] | select(.name=="ros2-publisher") | "\(.state) \(.detail)"'
```
Expected: the PUT prints a `ConfigSaved` body (`config_version` n) and `200`; then `ok publishing on /trajectory, 0 subscribers`.

Then subscribe in the publisher's own image (it has the message type), on the
same compose network, and send a launch after the window:
```sh
IMG=$(docker compose images ros2-publisher --format json | jq -r '.[0].Repository + ":" + .[0].Tag')
NET=agent-team-demo-e2e_default
docker run --rm --network "$NET" -e ROS_DOMAIN_ID=0 --entrypoint bash "$IMG" -c \
  'source /opt/ros/jazzy/setup.bash && source /opt/ros2-publisher/setup.bash 2>/dev/null; timeout 60 ros2 topic echo --once --qos-reliability reliable --qos-durability transient_local /trajectory --field launch_id'
```
Expected: within 60 s it prints the `launch_id` of the latest computed
trajectory (transient local: it is the latest, even if sent before the
subscription).

Restore the default after the check:
```sh
curl -s -X PUT "$CTL/api/config/ros2-publisher" -H 'content-type: application/json' \
  -d '{"values":{"domain_id":null,"static_peers":[],"trajectory_topic":"/trajectory"}}' >/dev/null
```
