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

Then subscribe from a sibling container of the publisher's own image (it has
the ROS2 CLI and the message type `ros2_publisher_msgs/msg/Trajectory`), on
the compose network, before sending a launch (after the window):
```sh
docker run --rm --network agent-team-demo-e2e_default -e ROS_DOMAIN_ID=0 -e ROS_HOME=/tmp/ros \
  --entrypoint bash agent-team-demo-e2e-ros2-publisher:latest -c \
  'source /opt/ros/jazzy/setup.bash && source /opt/ros2_publisher/setup.bash && timeout 400 ros2 topic echo --once --qos-reliability reliable --qos-durability transient_local /trajectory --field launch_id'
curl -s -X POST "$API/launches" -H 'content-type: application/json' -d "$REF"   # in another shell
```
Expected: the subscriber prints the `launch_id` of the 202, then `---`, and
exits. (`ros2 topic list` in the same container lists `/trajectory`.)

Restore the default after the check:
```sh
curl -s -X PUT "$CTL/api/config/ros2-publisher" -H 'content-type: application/json' \
  -d '{"values":{"domain_id":null,"static_peers":[],"trajectory_topic":"/trajectory"}}' >/dev/null
```
